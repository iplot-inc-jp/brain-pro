import { Injectable, Logger } from '@nestjs/common';
import { TaskStatus, TaskPriority } from '@prisma/client';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { LlmRequestError } from './llm-error';
import { ClaudeService, ExtractedTaskNode } from './claude.service';
import { FileExtractionService } from '../knowledge/file-extraction.service';
import { LlmUsageContext } from './llm-usage-recorder.service';
import { nameKey, toKnownItems, toMatch, type KnownMatch } from '../known-items/known-items';
import { originalValues } from '../operation-history/deleted';

export interface ExcelImportResult {
  created: number; // 作成タスク総数（子含む）
  rootCount: number; // ルート（大項目相当）件数
  preview: { title: string; childCount: number }[]; // 確認用プレビュー（最大30件）
  known: KnownMatch[]; // 登録済み・削除済みと同じだったので、作らなかったもの
}

/** 同じ場所にある、同じ名前のタスクを見つけるための一覧 */
interface Placed {
  live: Map<string, { id: string; match: KnownMatch }>;
  gone: Map<string, KnownMatch>;
  /** 親 → 次の表示順 */
  nextOrder: Map<string | null, number>;
  found: Map<string, KnownMatch>;
}
const placeOf = (parentId: string | null, title: string) => `${parentId ?? ''}|${nameKey(title)}`;

/**
 * Excel(.xlsx) を生成AIで読み取り、大項目/中項目などの階層を推測して Task を自動生成するサービス。
 * xlsx → Markdown(表) → Claude(入れ子JSON) → Task を parentId で再帰生成。
 * 同じ場所に同じ名前のタスクがあれば作らず、その下に新しいものだけを足す。前に削除したタスクは、その下も含めて作らない。
 */
@Injectable()
export class ExcelTaskImportService {
  private readonly logger = new Logger(ExcelTaskImportService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly claude: ClaudeService,
    private readonly fileExtraction: FileExtractionService,
  ) {}

  async importFromXlsx(opts: {
    projectId: string;
    bytes: Buffer;
    instructions?: string;
    apiKey: string;
    userId: string;
  }): Promise<ExcelImportResult> {
    const extracted = await this.fileExtraction.extractText('spreadsheet', opts.bytes);
    const markdown = (extracted.text ?? '').trim();
    if (!markdown) {
      throw new Error('Excelから表データを抽出できませんでした（空のファイルの可能性）');
    }

    const usage: LlmUsageContext = {
      projectId: opts.projectId,
      area: 'OTHER', // Excel→タスク取り込み（専用areaは設けず OTHER に集約）
      userId: opts.userId,
    };

    let nodes: ExtractedTaskNode[];
    try {
      nodes = await this.claude.extractTasksFromSpreadsheet(
        markdown,
        opts.instructions,
        opts.apiKey,
        usage,
      );
    } catch (e) {
      if (e instanceof LlmRequestError) throw e;
      this.logger.warn(`Excel import retry after parse error: ${(e as Error).message}`);
      nodes = await this.claude.extractTasksFromSpreadsheet(
        markdown,
        opts.instructions,
        opts.apiKey,
        usage,
      );
    }

    const placed = await this.readPlaced(opts.projectId);

    let created = 0;
    let rootCount = 0;
    const preview: { title: string; childCount: number }[] = [];
    for (const node of nodes) {
      const n = await this.createNode(opts.projectId, node, null, placed);
      if (n > 0) {
        created += n;
        rootCount++;
        preview.push({
          title: (node.title ?? '').trim().slice(0, 60),
          childCount: node.children?.length ?? 0,
        });
      }
    }

    this.logger.log(
      `Excel import: created ${created} tasks (${rootCount} roots) for project ${opts.projectId}`,
    );
    return { created, rootCount, preview: preview.slice(0, 30), known: Array.from(placed.found.values()) };
  }

  private async readPlaced(projectId: string): Promise<Placed> {
    const columns = { id: true, parentId: true, title: true, status: true, order: true } as const;
    const [live, gone] = await Promise.all([
      this.prisma.task.findMany({ where: { projectId }, select: columns, orderBy: { order: 'desc' } }),
      this.prisma.task.findMany({
        where: { projectId, isDeleted: true },
        select: { ...columns, isDeleted: true, deletedAt: true, deletedById: true },
        orderBy: { deletedAt: 'asc' },
      }),
    ]);
    const placed: Placed = { live: new Map(), gone: new Map(), nextOrder: new Map(), found: new Map() };
    for (const row of live) {
      placed.nextOrder.set(row.parentId, Math.max(placed.nextOrder.get(row.parentId) ?? 0, row.order + 1));
      for (const item of toKnownItems('task', [row])) placed.live.set(placeOf(row.parentId, row.title), { id: row.id, match: toMatch(item) });
    }
    for (const row of gone) {
      const { parentId } = originalValues('task', row) as { parentId: string | null };
      for (const item of toKnownItems('task', [row])) placed.gone.set(placeOf(parentId, item.name), toMatch(item));
    }
    return placed;
  }

  /** 1ノードを作成し、children を再帰生成する。作成総数を返す（title空はスキップ=0）。 */
  private async createNode(
    projectId: string,
    node: ExtractedTaskNode,
    parentId: string | null,
    placed: Placed,
  ): Promise<number> {
    const title = (node.title ?? '').trim();
    if (!title) return 0;

    const children = node.children ?? [];
    const addChildren = async (id: string) => {
      let count = 0;
      for (const child of children) count += await this.createNode(projectId, child, id, placed);
      return count;
    };
    const place = placeOf(parentId, title);
    const same = placed.live.get(place);
    const known = same?.match ?? placed.gone.get(place);
    if (known) placed.found.set(known.id, known);
    if (same) return addChildren(same.id);
    if (known) return 0;

    const order = placed.nextOrder.get(parentId) ?? 0;
    placed.nextOrder.set(parentId, order + 1);
    const task = await this.prisma.task.create({
      data: {
        projectId,
        parentId,
        title: title.slice(0, 500),
        description: node.description?.trim() || null,
        status: mapStatus(node.status),
        priority: mapPriority(node.priority),
        assigneeName: node.assigneeName?.trim() || null,
        startDate: parseDate(node.startDate),
        dueDate: parseDate(node.dueDate),
        order,
      },
    });

    return 1 + (await addChildren(task.id));
  }
}

function mapStatus(v?: string | null): TaskStatus {
  const s = (v ?? '').trim().toUpperCase();
  if (s === 'IN_PROGRESS' || s.includes('進行') || s.includes('対応中')) return 'IN_PROGRESS';
  if (s === 'RESOLVED' || s.includes('解決') || s.includes('完了')) return 'RESOLVED';
  if (s === 'CLOSED' || s.includes('クローズ') || s.includes('終了')) return 'CLOSED';
  return 'OPEN';
}

function mapPriority(v?: string | null): TaskPriority {
  const s = (v ?? '').trim().toUpperCase();
  if (s === 'HIGH' || s.includes('高') || s === '高') return 'HIGH';
  if (s === 'LOW' || s.includes('低')) return 'LOW';
  return 'MEDIUM';
}

function parseDate(v?: string | null): Date | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  // YYYY-MM-DD / YYYY/MM/DD を許容。
  const m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return isNaN(d.getTime()) ? null : d;
}
