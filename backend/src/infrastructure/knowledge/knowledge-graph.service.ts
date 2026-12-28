import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EntityNotFoundError } from '../../domain';
import { watchGone, type KnownMatch } from '../known-items/known-items';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { buildMergePlan, type ExtractionInput } from './lib/merge-plan';
import { normalizeLabel } from './lib/normalize-label';

export interface GraphWriteResult {
  nodes: number;
  mentions: number;
  relations: number;
  /** 前に削除されているので、作り直さなかったもの */
  known: KnownMatch[];
}

/** AI に見せる、グラフの名前の数 */
const MAX_LABELS = 300;
/** 文書を読ませるときに伝える名前。登録済みは表記をそろえ、人が削除したものは取り出さない */
export async function graphLabels(prisma: PrismaService, projectId: string): Promise<{ knownLabels: string[]; removedLabels?: string[] }> {
  const known = await prisma.knowledgeNode.findMany({ where: { projectId }, select: { label: true }, orderBy: { mentionCount: 'desc' }, take: MAX_LABELS });
  const knownLabels = known.map((node) => node.label);
  const removedLabels = (await watchGone(prisma, 'knowledgeNode', { projectId }, knownLabels)).names.slice(0, MAX_LABELS);
  return { knownLabels, ...(removedLabels.length > 0 && { removedLabels }) };
}

/** 文書1件とグラフとのつながり。READ=読んだ / CHANGED=読んだあとに文が変わった / null=まだ */
export const GRAPH_READ = 'READ';
export const GRAPH_CHANGED = 'CHANGED';

const SNIPPET = 120;

/** 名前の出てくる文を抜き出す。全角・半角、大文字・小文字は区別しない。 */
export function snippetOf(text: string | null | undefined, label: string): string | null {
  const wanted = normalizeLabel(label);
  if (!text || !wanted) return null;
  for (const raw of text.split(/\n|(?<=。)/)) {
    const line = raw.replace(/^[#>\-*・\s|]+/, '').trim();
    const at = normalizeLabel(line).indexOf(wanted);
    if (at < 0) continue;
    if (line.length <= SNIPPET) return line;
    const from = Math.max(0, Math.min(at - 40, line.length - SNIPPET));
    return line.slice(from, from + SNIPPET);
  }
  return null;
}

/**
 * 文書1件から取り出したタグ・実体・関係を、グラフにつなぐ。その文書の前の分は入れ替える。
 * 同じ名前のノードがもうあれば、種類が違ってもそこにつなぐ（同じものを2つ作らない）。前に削除したものは作り直さない。
 */
export async function mergeIntoGraph(
  tx: Prisma.TransactionClient,
  input: { projectId: string; documentId: string; text: string | null; extraction: ExtractionInput },
): Promise<GraphWriteResult> {
  const { projectId, documentId, text } = input;
  const plan = buildMergePlan(input.extraction);
  const gone = await watchGone(tx, 'knowledgeNode', { projectId });

  // 外れたノードの件数も数え直すため、消す前に控える
  const before = await tx.knowledgeMention.findMany({ where: { documentId }, select: { nodeId: true } });
  await tx.knowledgeMention.deleteMany({ where: { documentId } });
  await tx.knowledgeRelation.deleteMany({ where: { sourceDocumentId: documentId } });

  const existing = plan.nodes.length
    ? await tx.knowledgeNode.findMany({
        where: { projectId, normalizedLabel: { in: plan.nodes.map((n) => n.normalizedLabel) } },
        select: { id: true, type: true, normalizedLabel: true, entityKind: true, description: true },
      })
    : [];
  const idOf = new Map<string, string>();
  const nodes = plan.nodes.filter((node) => existing.some((e) => e.normalizedLabel === node.normalizedLabel) || !gone.skips(node.label));
  for (const node of nodes) {
    const same = existing.filter((e) => e.normalizedLabel === node.normalizedLabel);
    const hit = same.find((e) => e.type === node.type) ?? same[0];
    if (hit) {
      // 表記は今あるものを残し、空いている所だけ補う
      const fill = {
        ...(node.entityKind && hit.type === 'ENTITY' && !hit.entityKind ? { entityKind: node.entityKind } : {}),
        ...(node.description && !hit.description ? { description: node.description } : {}),
      };
      if (Object.keys(fill).length > 0) await tx.knowledgeNode.update({ where: { id: hit.id }, data: fill });
      idOf.set(node.normalizedLabel, hit.id);
      continue;
    }
    // 同時に走る別の処理が先に作っていても落ちないよう upsert にする
    const made = await tx.knowledgeNode.upsert({
      where: { projectId_type_normalizedLabel: { projectId, type: node.type, normalizedLabel: node.normalizedLabel } },
      create: {
        projectId,
        type: node.type,
        entityKind: node.entityKind ?? null,
        label: node.label,
        normalizedLabel: node.normalizedLabel,
        description: node.description ?? null,
      },
      update: {},
      select: { id: true },
    });
    idOf.set(node.normalizedLabel, made.id);
  }

  const mentions = nodes.map((node) => ({
    projectId,
    documentId,
    nodeId: idOf.get(node.normalizedLabel)!,
    snippet: snippetOf(text, node.label),
  }));
  if (mentions.length > 0) await tx.knowledgeMention.createMany({ data: mentions, skipDuplicates: true });

  const relations = new Map<string, Prisma.KnowledgeRelationCreateManyInput>();
  for (const rel of plan.relations) {
    const fromNodeId = idOf.get(rel.fromKey);
    const toNodeId = idOf.get(rel.toKey);
    if (!fromNodeId || !toNodeId || fromNodeId === toNodeId) continue;
    const label = rel.label ?? null;
    relations.set(JSON.stringify([fromNodeId, toNodeId, label]), { projectId, fromNodeId, toNodeId, label, sourceDocumentId: documentId });
  }
  if (relations.size > 0) {
    await tx.knowledgeRelation.createMany({ data: Array.from(relations.values()), skipDuplicates: true });
  }

  for (const nodeId of new Set([...idOf.values(), ...before.map((m) => m.nodeId)])) {
    const mentionCount = await tx.knowledgeMention.count({ where: { nodeId } });
    await tx.knowledgeNode.update({ where: { id: nodeId }, data: { mentionCount } });
  }
  return { nodes: idOf.size, mentions: mentions.length, relations: relations.size, known: gone.known() };
}

/** 文書をナレッジグラフにつなぐ。取り出すのは AI でも、API・MCP から渡された内容でもよい。 */
@Injectable()
export class KnowledgeGraphService {
  constructor(private readonly prisma: PrismaService) {}

  /** まだグラフにつながっていない文書と、つないだあとに文が変わった文書。 */
  async pending(projectId: string): Promise<{ documents: Array<{ id: string; title: string }> }> {
    const documents = await this.prisma.knowledgeDocument.findMany({
      where: {
        projectId,
        AND: [
          { OR: [{ graphState: GRAPH_CHANGED }, { graphState: null, mentions: { none: {} } }] },
          { OR: [{ contentText: { gt: '' } }, { sourceType: 'ATTACHMENT', sourceRef: { not: null } }] },
        ],
      },
      select: { id: true, title: true },
      orderBy: { createdAt: 'asc' },
    });
    return { documents };
  }

  async write(projectId: string, documentId: string, extraction: ExtractionInput): Promise<GraphWriteResult> {
    const doc = await this.prisma.knowledgeDocument.findFirst({
      where: { id: documentId, projectId },
      select: { contentText: true },
    });
    if (!doc) throw new EntityNotFoundError('KnowledgeDocument', documentId);
    return this.prisma.$transaction(
      async (tx) => {
        const result = await mergeIntoGraph(tx, { projectId, documentId, text: doc.contentText, extraction });
        await tx.knowledgeDocument.update({ where: { id: documentId }, data: { graphState: GRAPH_READ } });
        return result;
      },
      { timeout: 30_000 },
    );
  }
}
