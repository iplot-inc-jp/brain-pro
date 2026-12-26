import * as fs from 'fs';
import * as path from 'path';
import type { Prisma } from '@prisma/client';

const UPLOAD_DIR = path.join(process.cwd(), 'uploads');

/** ファイル名をディスク保存用にサニタイズ（パス区切り・制御文字を除去） */
function sanitizeFilename(name: string): string {
  return (name || 'file')
    .replace(/[/\\]/g, '_')
    .replace(/[\x00-\x1f]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 200);
}

/** 旧方式（ディスク保存）の実体の置き場所 */
export function attachmentDiskPath(row: { id: string; filename: string }): string {
  return path.join(UPLOAD_DIR, `${row.id}-${sanitizeFilename(row.filename)}`);
}

/** 旧方式の実体が残っていれば消す（serverless の read-only FS でも例外にしない） */
export function removeAttachmentFromDisk(row: { id: string; filename: string }): void {
  try {
    const diskPath = attachmentDiskPath(row);
    if (fs.existsSync(diskPath)) fs.unlinkSync(diskPath);
  } catch {
    // 実体が無くても・消せなくても無視
  }
}

/**
 * どこからも使われていない添付だけを消す。消したら行を返す。
 * 取り込み・ナレッジは外部キーを持たず sourceRef で指しているので、別に確かめる。
 */
export async function deleteAttachmentIfUnused(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<{ id: string; filename: string } | null> {
  const source = { where: { sourceType: 'ATTACHMENT' as const, sourceRef: id }, select: { id: true } };
  if (await tx.ingestionFile.findFirst(source)) return null;
  if (await tx.knowledgeDocument.findFirst(source)) return null;
  const row = await tx.attachment.findUnique({ where: { id }, select: { id: true, filename: true } });
  const { count } = await tx.attachment.deleteMany({
    where: {
      id,
      phaseId: null,
      taskId: null,
      informationTypeId: null,
      flowId: null,
      diagramElements: { none: {} },
      nodeAttachments: { none: {} },
      externalMaterialImports: { none: {} },
      meetingDocuments: { none: {} },
    },
  });
  return count > 0 ? row : null;
}
