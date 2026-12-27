/** 会議の全文（文字起こし）。行の頭の時刻と話者を分けて読みやすくする。 */

export interface TranscriptLine {
  heading: boolean;
  time: string | null;
  speaker: string | null;
  text: string;
}

const TIME = '(?:\\d+:)?\\d+:\\d{2}';
const HEADING = /^#{1,6}\s+(.+)$/;
const TIMED = new RegExp(`^\\[(${TIME})\\]\\s*(?:([^:：\\s][^:：]{0,29}?)[:：]\\s+)?(.*)$`);
const NAMED = new RegExp(`^([^:：]{1,30}?)\\s*\\((${TIME})\\)\\s*[:：]\\s*(.*)$`);

export function transcriptLines(text: string): TranscriptLine[] {
  return text.split('\n').flatMap((raw): TranscriptLine[] => {
    const line = raw.trim();
    if (!line) return [];
    const heading = HEADING.exec(line);
    if (heading) return [{ heading: true, time: null, speaker: null, text: heading[1] }];
    const timed = TIMED.exec(line);
    if (timed) return [{ heading: false, time: timed[1], speaker: timed[2] ?? null, text: timed[3] }];
    const named = NAMED.exec(line);
    if (named) return [{ heading: false, time: named[2], speaker: named[1], text: named[3] }];
    return [{ heading: false, time: null, speaker: null, text: line }];
  });
}

/** 探すときの文字。全角・半角、大文字・小文字を区別しない。 */
export const searchForm = (text: string) => text.normalize('NFKC').toLowerCase();

/** 言葉を含む行の番号。 */
export function hitLines(lines: TranscriptLine[], query: string): number[] {
  const wanted = searchForm(query).trim();
  return wanted ? lines.flatMap((line, i) => (searchForm(line.text).includes(wanted) ? [i] : [])) : [];
}

const CUE = /^((?:\d+:)?\d+:\d{2})[.,]\d+\s*-->/;

/** 字幕（vtt・srt）を「[時刻] 話者: 文」の行に直す。 */
function fromSubtitles(text: string): string {
  return text
    .split(/\r?\n\s*\r?\n/)
    .flatMap((block) => {
      const rows = block.split(/\r?\n/);
      const at = rows.findIndex((row) => CUE.test(row));
      if (at < 0) return [];
      const spoken = rows
        .slice(at + 1)
        .map((row) => row.replace(/<v(?:\.\S+)?\s+([^>]+)>/g, '$1: ').replace(/<[^>]*>/g, '').trim())
        .filter(Boolean)
        .join(' ');
      return spoken ? [`[${CUE.exec(rows[at])![1]}] ${spoken}`] : [];
    })
    .join('\n');
}

export const TRANSCRIPT_FILES = '.txt,.md,.vtt,.srt';

export async function readTranscriptFile(file: File): Promise<string> {
  const kind = /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase();
  if (!kind || !TRANSCRIPT_FILES.split(',').includes(`.${kind}`)) {
    throw new Error('読めるのは txt・md・vtt・srt のファイルです。Word などは、中の文をコピーして貼り付けてください。');
  }
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error('ファイルを読めませんでした'));
    reader.readAsArrayBuffer(file);
  });
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('shift_jis').decode(bytes);
  }
  return kind === 'vtt' || kind === 'srt' ? fromSubtitles(text) : text;
}
