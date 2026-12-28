import { fetchFile } from '@/lib/file-url';
import type { OfficeKind } from './office-kind';

/** 資料の本体を読み込む。 */
export async function loadOffice(url: string, kind: OfficeKind): Promise<{ bytes: ArrayBuffer; kind: OfficeKind }> {
  const res = await fetchFile(url);
  if (!res.ok) throw new Error('ファイルを読み込めませんでした。削除されたか、閲覧権限がない可能性があります。');
  return { bytes: await res.arrayBuffer(), kind };
}
