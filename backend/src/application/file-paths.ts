/**
 * 保管したファイルの、API の返事に載せる場所。
 *
 * 保管庫の URL（Vercel Blob）は、知っていれば誰でも開けてしまうので外へ出さない。
 * 代わりに、ログインとプロジェクトの権限を確かめる受け渡し口（file.controller.ts）の場所を返す。
 */

/** LINE・Slack の原本など、受け渡し口からも渡さないもの（external-materials の download-url だけが渡す） */
export const isSealedOriginal = (ref: string | null | undefined): boolean =>
  !!ref?.startsWith('private-blob:');

/** 中身を開ける場所か（'drive:…' のような目印だけのものを除く） */
const canOpen = (ref: string | null | undefined): boolean =>
  !!ref && !isSealedOriginal(ref) && /^(https?:|file:|private-file:|\/)/i.test(ref);

const throughGate = (kind: string) => (id: string, ref: string | null | undefined) =>
  canOpen(ref) ? `/api/${kind}/${id}/file` : null;

export const pageScreenshotFilePath = throughGate('page-screenshots');
export const screenImageFilePath = throughGate('screen-images');
export const knowledgeDocumentFilePath = throughGate('knowledge-documents');
export const ingestionFilePath = throughGate('ingestion-files');

/** 受け渡し口の場所（API のドメインつきでもよい）から、スクリーンショットの ID を取り出す */
export function pageScreenshotIdOf(url: string): string | null {
  return /^(?:https?:\/\/[^/]+)?\/api\/page-screenshots\/([^/?#]+)\/file(?:[?#]|$)/i.exec(url)?.[1] ?? null;
}

/** Vercel Blob のホストか */
export function isVercelBlobUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'blob.vercel-storage.com' || host.endsWith('.blob.vercel-storage.com');
  } catch {
    return false;
  }
}
