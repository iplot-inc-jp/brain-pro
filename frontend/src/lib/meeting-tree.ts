/** 会議体 → 開いた会議 → その回の資料。サイドメニューとミーティングドキュメントの画面で、同じ並びにする。 */

type Series = { id: string; name: string; order?: number };
type Held = { id: string; meetingId: string | null; title: string; heldAt: string | null };
type Doc = { id: string; meetingId: string; occurrenceId?: string | null; title: string; order?: number };

export interface MeetingBranch<M, O, D> {
  /** null = どの会議体にも属さない、単発の会議。 */
  meeting: M | null;
  /** 開いた会議。新しい順。 */
  held: { occurrence: O; docs: D[] }[];
  /** 開催回を選んでいない資料。 */
  loose: D[];
}

const pushTo = <T,>(map: Map<string, T[]>, key: string, item: T) => map.set(key, [...(map.get(key) ?? []), item]);

export const byNewest = (a: Pick<Held, 'heldAt'>, b: Pick<Held, 'heldAt'>) => (b.heldAt ?? '').localeCompare(a.heldAt ?? '');

export function meetingTree<M extends Series, O extends Held, D extends Doc>(meetings: M[], occurrences: O[], docs: D[]): MeetingBranch<M, O, D>[] {
  const known = new Set(meetings.map((m) => m.id));
  const seriesOf = new Map(occurrences.map((o) => [o.id, o.meetingId]));
  const heldBy = new Map<string, O[]>();
  const docsOf = new Map<string, D[]>();
  const looseOf = new Map<string, D[]>();
  for (const o of [...occurrences].sort(byNewest)) pushTo(heldBy, o.meetingId && known.has(o.meetingId) ? o.meetingId : '', o);
  for (const d of [...docs].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.title.localeCompare(b.title, 'ja'))) {
    // 会議体を変えた会議の資料は、元の会議体の下に残す
    if (d.occurrenceId && seriesOf.get(d.occurrenceId) === d.meetingId) pushTo(docsOf, d.occurrenceId, d);
    else pushTo(looseOf, d.meetingId, d);
  }
  const heldIn = (key: string) => (heldBy.get(key) ?? []).map((occurrence) => ({ occurrence, docs: docsOf.get(occurrence.id) ?? [] }));
  const branches: MeetingBranch<M, O, D>[] = [...meetings]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, 'ja'))
    .map((meeting) => ({ meeting, held: heldIn(meeting.id), loose: looseOf.get(meeting.id) ?? [] }));
  const single = heldIn('');
  return single.length > 0 ? [...branches, { meeting: null, held: single, loose: [] }] : branches;
}

export const SINGLE_MEETINGS = '単発の会議';

/** 「12/10」。日付の無い会議は「日付なし」。 */
export const heldOn = (heldAt: string | null) =>
  heldAt ? new Date(heldAt).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' }) : '日付なし';

/** 「2026/12/10 第3回 定例会」 */
export const occurrenceLabel = (o: Pick<Held, 'title' | 'heldAt'>) => {
  const day = o.heldAt ? new Date(o.heldAt).toLocaleDateString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric' }) : null;
  return [day, o.title || '（無題）'].filter(Boolean).join(' ');
};
