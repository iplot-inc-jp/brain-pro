/** その場で表示できる Office の種類。slides=PowerPoint / document=Word / sheet=Excel・CSV */
export type OfficeKind = 'slides' | 'document' | 'sheet';

const BY_EXTENSION: Record<string, OfficeKind> = {
  pptx: 'slides',
  pptm: 'slides',
  docx: 'document',
  docm: 'document',
  xlsx: 'sheet',
  xlsm: 'sheet',
  csv: 'sheet',
};
const extension = (filename: string) => /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase() ?? '';

export function officeKind(filename: string, mimeType = ''): OfficeKind | null {
  const known = BY_EXTENSION[extension(filename)];
  if (known) return known;
  if (mimeType.includes('presentationml')) return 'slides';
  if (mimeType.includes('wordprocessingml')) return 'document';
  if (mimeType.includes('spreadsheetml')) return 'sheet';
  return null;
}

/** 2003 年までの形式。ブラウザでは読めないので、新しい形式で保存し直してもらう。 */
export const isOldOffice = (filename: string) => ['doc', 'ppt', 'xls'].includes(extension(filename));
