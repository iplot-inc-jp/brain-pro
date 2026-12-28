import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { knowledgeDocumentFilePath } from '../../file-paths';
import { KnowledgeDocumentOutput } from './knowledge-output';

/** 文書の情報に、資料としての情報（日付・版・出どころ・確かさ）を足した形。本文は含まない。 */
export interface KnowledgeDocumentDetailOutput extends KnowledgeDocumentOutput {
  /** 資料の日付（YYYY-MM-DD） */
  docDate: string | null;
  version: string | null;
  /** true=最新 / false=旧版 / null=未設定 */
  isLatest: boolean | null;
  /** 取り込み元の番号 */
  externalRef: string | null;
  source: Prisma.JsonValue;
  confidence: string | null;
}

export interface KnowledgeDocumentListItem extends KnowledgeDocumentDetailOutput {
  /** 読める全文があるか */
  hasContent: boolean;
}

export interface KnowledgeDocumentContentOutput extends KnowledgeDocumentDetailOutput {
  contentText: string | null;
  /** 今の全文の目印。全文を直すとき baseContentHash に付けて送ると、ほかの人の変更を上書きしない */
  contentHash: string;
}

/** 本文（大きい）を読まない select。 */
export const DOCUMENT_DETAIL_SELECT = {
  id: true,
  projectId: true,
  ingestionFileId: true,
  title: true,
  summary: true,
  sourceType: true,
  sourceRef: true,
  blobUrl: true,
  mimeType: true,
  positionX: true,
  positionY: true,
  createdAt: true,
  updatedAt: true,
  docDate: true,
  version: true,
  isLatest: true,
  externalRef: true,
  source: true,
  confidence: true,
} satisfies Prisma.KnowledgeDocumentSelect;

type DetailRow = Prisma.KnowledgeDocumentGetPayload<{ select: typeof DOCUMENT_DETAIL_SELECT }>;

export function toDocumentDetail(row: DetailRow): KnowledgeDocumentDetailOutput {
  return {
    ...row,
    blobUrl: knowledgeDocumentFilePath(row.id, row.blobUrl),
    docDate: row.docDate ? row.docDate.toISOString().slice(0, 10) : null,
  };
}

export function contentHashOf(text: string | null): string {
  return createHash('sha1').update(text ?? '').digest('hex');
}

export function toDocumentContent(
  row: DetailRow & { contentText: string | null },
): KnowledgeDocumentContentOutput {
  return {
    ...toDocumentDetail(row),
    contentText: row.contentText,
    contentHash: contentHashOf(row.contentText),
  };
}
