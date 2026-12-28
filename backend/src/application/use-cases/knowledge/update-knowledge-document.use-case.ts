import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EntityNotFoundError,
  ValidationError,
  normalizeSource,
  toJstDay,
  toText,
} from '../../../domain';
import { GRAPH_CHANGED } from '../../../infrastructure/knowledge/knowledge-graph.service';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import {
  ProjectAccessService,
  AccessPrincipal,
} from '../../../infrastructure/services/project-access.service';
import {
  DOCUMENT_DETAIL_SELECT,
  KnowledgeDocumentDetailOutput,
  contentHashOf,
  toDocumentDetail,
} from './knowledge-document-detail';

export interface UpdateKnowledgeDocumentInput {
  principal: AccessPrincipal;
  id: string;
  title?: string;
  summary?: string | null;
  contentText?: string | null;
  /** 直し始めたときの contentHash。違っていたら、ほかの人が先に直している */
  baseContentHash?: string;
  docDate?: string | null;
  version?: string | null;
  isLatest?: boolean | null;
  externalRef?: string | null;
  source?: Record<string, unknown> | null;
  confidence?: string | null;
}

const contentConflict = () =>
  new ConflictException(
    '他のユーザーがこの文書の全文を編集しました。入力した文をコピーしてから、画面を開き直してください',
  );

/**
 * ナレッジ文書の更新（題名・要約・全文・資料の情報）。送られた項目だけを書く。
 */
@Injectable()
export class UpdateKnowledgeDocumentUseCase {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  async execute(
    input: UpdateKnowledgeDocumentInput,
  ): Promise<KnowledgeDocumentDetailOutput & { contentHash?: string }> {
    const { id } = input;
    const current = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: { projectId: true },
    });
    if (!current) throw new EntityNotFoundError('KnowledgeDocument', id);
    await this.projectAccess.assertPrincipalAccess(input.principal, current.projectId, 'edit');

    const data = this.toData(input);
    if (data.externalRef) {
      await this.assertFreeRef(current.projectId, id, data.externalRef as string);
    }
    if (input.contentText !== undefined) {
      data.contentText = input.contentText;
      data.graphState = GRAPH_CHANGED;
    }
    const base = await this.assertFreshContent(input);
    // 読んでから書くまでの間に全文が変わった場合も、条件に合わず 0 件になる
    const { count } = await this.prisma.knowledgeDocument.updateMany({
      where: { id, ...base },
      data,
    });
    if (count === 0) throw contentConflict();
    const row = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: DOCUMENT_DETAIL_SELECT,
    });
    if (!row) throw new EntityNotFoundError('KnowledgeDocument', id);
    return {
      ...toDocumentDetail(row),
      ...(input.contentText !== undefined ? { contentHash: contentHashOf(input.contentText) } : {}),
    };
  }

  private toData(input: UpdateKnowledgeDocumentInput): Prisma.KnowledgeDocumentUpdateManyMutationInput {
    const data: Prisma.KnowledgeDocumentUpdateManyMutationInput = {};
    if (input.title !== undefined) {
      const title = toText(input.title);
      if (!title) throw new ValidationError('題名を入力してください');
      data.title = title;
    }
    for (const key of ['summary', 'version', 'externalRef'] as const) {
      if (input[key] !== undefined) data[key] = toText(input[key]);
    }
    if (input.docDate !== undefined) data.docDate = toJstDay(input.docDate);
    if (input.isLatest !== undefined) data.isLatest = input.isLatest;
    if (input.confidence !== undefined) data.confidence = input.confidence;
    if (input.source !== undefined) {
      const source = normalizeSource(input.source);
      data.source = source ? (source as Prisma.InputJsonValue) : Prisma.DbNull;
    }
    return data;
  }

  /** 直し始めた後に、ほかの人が全文を直していないか。書き込みの条件に使う今の全文を返す。 */
  private async assertFreshContent({
    id,
    contentText,
    baseContentHash,
  }: UpdateKnowledgeDocumentInput): Promise<{ contentText?: string | null }> {
    if (contentText === undefined || baseContentHash === undefined) return {};
    const row = await this.prisma.knowledgeDocument.findUnique({
      where: { id },
      select: { contentText: true },
    });
    const current = row?.contentText ?? null;
    if (contentHashOf(current) !== baseContentHash) throw contentConflict();
    return { contentText: current };
  }

  /** 取り込みは番号で文書を見分けるので、同じ案件で重ねない。 */
  private async assertFreeRef(projectId: string, id: string, externalRef: string): Promise<void> {
    const other = await this.prisma.knowledgeDocument.findFirst({
      where: { projectId, externalRef, id: { not: id } },
      select: { title: true },
    });
    if (!other) return;
    throw new ConflictException(
      `取込元の番号「${externalRef}」は、「${other.title}」で使われています`,
    );
  }
}
