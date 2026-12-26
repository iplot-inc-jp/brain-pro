/** 会議の記録（議事録・決定事項など）の書式。「・」や「-」で始まる行は箇条書き、「#」で始まる行は見出し。 */

export type NoteBlock = { type: 'heading' | 'text'; text: string } | { type: 'list'; items: string[] };

export function noteBlocks(note: string): NoteBlock[] {
  const blocks: NoteBlock[] = [];
  for (const raw of note.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    const item = /^(?:[・●•]\s*|[-*]\s+)(.+)$/.exec(line);
    const last = blocks[blocks.length - 1];
    if (heading) blocks.push({ type: 'heading', text: heading[1] });
    else if (!item) blocks.push({ type: 'text', text: line });
    else if (last?.type === 'list') last.items.push(item[1]);
    else blocks.push({ type: 'list', items: [item[1]] });
  }
  return blocks;
}

/** 太字（**〜**）で分ける。奇数番目が太字。 */
export const boldParts = (text: string): string[] => text.split(/\*\*(.+?)\*\*/);

type MeetingNotes = {
  agenda?: string | null;
  minutes?: string | null;
  decisions?: string | null;
  nextActions?: string | null;
};

/** 書いてある項目だけを、読む順に並べる。 */
export const noteSections = (meeting: MeetingNotes): { title: string; note: string }[] =>
  [
    { title: '議題', note: meeting.agenda },
    { title: '議事録', note: meeting.minutes },
    { title: '決定事項', note: meeting.decisions },
    { title: 'ネクストアクション', note: meeting.nextActions },
  ].filter((s): s is { title: string; note: string } => !!s.note?.trim());
