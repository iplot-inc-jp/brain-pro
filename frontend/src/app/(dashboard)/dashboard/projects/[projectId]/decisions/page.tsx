'use client';

/**
 * 決定の記録。何を・いつ・だれが・なぜ決めたかと、やめた案を残す。
 * 決め直したときは新しい決定で置き換え、前の決定・次の決定へたどれる。
 */

import { Button } from '@/components/ui/button';
import { BarSearch, BarTabs } from '@/components/ui/page-bar-tools';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Plus, Search } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { SortableTh } from '@/components/ui/sortable-th';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import { useReadOnly } from '@/components/read-only-context';
import { ErrorNote } from '@/components/records/record-modal';
import { DecisionBadge, DecisionDetail, DecisionForm } from '@/components/decisions/decision-dialog';
import { useTableSort } from '@/lib/use-table-sort';
import { cn } from '@/lib/utils';
import { DECISION_STATUSES, DECISION_STATUS_META, decisionApi, matchesDecision, type Decision, type DecisionStatus } from '@/lib/decisions';
import { listMeetingOccurrences, type MeetingOccurrence } from '@/lib/meeting-occurrences';
import { shortDate } from '@/lib/record-fields';
import { DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';

const SORT_BY: Record<string, (d: Decision) => string | number | null> = {
  decidedAt: (d) => d.decidedAt,
  title: (d) => d.title,
  decidedBy: (d) => d.decidedBy,
  meeting: (d) => d.meeting?.title ?? null,
  status: (d) => DECISION_STATUSES.indexOf(d.status),
};

export default function DecisionsPage() {
  const projectId = useParams().projectId as string;
  const deleted = useDeletedItems(projectId, ['decision']);
  const router = useRouter();
  const pathname = usePathname();
  // 開いている決定は URL（?id=）で持つ。リンクを人に渡せて、戻るボタンで前の決定に戻れる。
  const openId = useSearchParams().get('id');
  const { canEdit } = useReadOnly();

  const [rows, setRows] = useState<Decision[]>([]);
  const [meetings, setMeetings] = useState<MeetingOccurrence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<DecisionStatus | ''>('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<{ decision: Decision | null; supersedes: Decision | null } | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await decisionApi.list(projectId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '取得できませんでした');
    } finally {
      setLoading(false);
    }
  }, [projectId]);
  useEffect(() => {
    void load();
    listMeetingOccurrences(projectId).then(setMeetings, () => undefined);
  }, [load, projectId]);

  const open = useCallback(
    (id: string | null) => router.push(id ? `${pathname}?id=${id}` : pathname, { scroll: false }),
    [router, pathname],
  );
  const current = openId ? rows.find((r) => r.id === openId) : undefined;
  const missing = !!openId && !loading && !current;

  const found = useMemo(() => rows.filter((r) => matchesDecision(r, '', q)), [rows, q]);
  const visible = useMemo(() => found.filter((r) => matchesDecision(r, status, '')), [found, status]);
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(visible, SORT_BY);

  const remove = async (row: Decision) => {
    const prev = row.supersedes && row.supersededBy.length === 0 ? `\n前の決定「${row.supersedes.title}」は「有効」に戻ります。` : '';
    if (!confirm(`「${row.title}」を削除しますか？${prev}`)) return;
    try {
      await decisionApi.remove(row.id);
      open(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '削除できませんでした');
    }
  };

  const th = (label: string, key: string, className = '') => (
    <SortableTh label={label} sortKey={key} current={sortKey} dir={sortDir} onToggle={toggleSort} className={cn('text-left text-xs font-semibold text-gray-600', className)} />
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="決定の記録"
        description="決定事項を、理由・不採用案・決定者と一緒に記録します。"
        help="後から決定の経緯を確認するための記録です。決定を変更したときは、前の決定を削除せずに新しい決定で置き換えます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        toolbar={
          <>
            <BarTabs
              label="状態"
              value={status}
              onChange={setStatus}
              items={(['', ...DECISION_STATUSES] as const).map((s) => ({
                value: s,
                label: s ? DECISION_STATUS_META[s].label : 'すべて',
                count: s ? found.filter((r) => r.status === s).length : found.length,
              }))}
            />
            <BarSearch label="検索" value={q} onChange={setQ} placeholder="決定事項・理由・不採用案で検索" />
          </>
        }
        actions={
          <>
            {canEdit && (
              <Button size="sm" className="h-8" onClick={() => setForm({ decision: null, supersedes: null })}>
                <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                追加
              </Button>
            )}
            <HowToPanel
              steps={[
                '「追加」で、決定事項・理由・不採用案を記録します。',
                '行を押すと、詳細と、前の決定・次の決定を確認できます。',
                '決定を変更したときは「新しい決定で置き換え」を押します。前の決定は「置き換え済み」になります。',
                '確認事項の回答や、実会議（議事録）の決定事項からも作成できます。',
              ]}
            />
            <FeatureSectionIo projectId={projectId} sectionKey="decisions" label="決定の記録" canEdit={canEdit} onDone={() => void load()} />
          </>
        }
      />

      <DeletedToggle deleted={deleted} />
      <ErrorNote>{error ?? (missing ? 'お探しの決定は見つかりませんでした。削除された可能性があります' : null)}</ErrorNote>

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white md:overflow-x-auto">
          <ResizableTable tableId="decisions" className="block w-full border-collapse text-sm md:table md:min-w-[860px]">
            <thead className="hidden md:table-header-group">
              <tr className="border-b border-gray-200 bg-gray-50">
                {th('決定日', 'decidedAt', 'w-28')}
                {th('決定事項', 'title', 'min-w-[280px]')}
                <th className="min-w-[200px] px-3 py-2 text-left text-xs font-semibold text-gray-600">理由</th>
                {th('決定者', 'decidedBy', 'w-32')}
                {th('会議', 'meeting', 'w-40')}
                {th('状態', 'status', 'w-32')}
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {sorted.map((d) => (
                <tr key={d.id} onClick={() => open(d.id)} data-testid="decision-row" className="block cursor-pointer border-b border-gray-100 p-3 align-top hover:bg-blue-50/40 md:table-row md:p-0">
                  <td className="inline-block pr-3 text-gray-600 md:table-cell md:whitespace-nowrap md:px-3 md:py-2.5">{shortDate(d.decidedAt) || <span className="text-gray-300">日付なし</span>}</td>
                  <td className="block md:table-cell md:px-3 md:py-2.5">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); open(d.id); }}
                      className={cn('text-left font-medium hover:underline', d.status === 'SUPERSEDED' ? 'text-gray-400 line-through' : 'text-[#050f3e]')}
                    >
                      {d.title}
                    </button>
                    {d.detail && <p className="mt-0.5 line-clamp-2 text-xs text-gray-500">{d.detail}</p>}
                    {d.supersedes && <p className="mt-0.5 text-[11px] text-gray-400">前の決定: {d.supersedes.title}</p>}
                    {d.supersededBy[0] && <p className="mt-0.5 text-[11px] text-gray-400">次の決定: {d.supersededBy[0].title}</p>}
                  </td>
                  <td className="hidden px-3 py-2.5 text-gray-700 md:table-cell"><span className="line-clamp-3 whitespace-pre-line">{d.reason}</span></td>
                  <td className={cn('text-gray-700 md:table-cell md:px-3 md:py-2.5', d.decidedBy ? 'inline-block pr-3' : 'hidden')}>{d.decidedBy}</td>
                  <td className="hidden px-3 py-2.5 text-xs text-gray-600 md:table-cell">{d.meeting?.title}</td>
                  <td className="inline-block pt-1 md:table-cell md:px-3 md:py-2.5"><DecisionBadge status={d.status} /></td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr className="block md:table-row">
                  <td colSpan={6} className="block px-4 py-10 text-center text-sm text-gray-400 md:table-cell">
                    {rows.length > 0 ? '条件に合う決定がありません。' : error ? '' : canEdit ? 'まだ決定の記録がありません。「追加」から記録してください。' : 'まだ決定の記録がありません。'}
                  </td>
                </tr>
              )}
              <DeletedRows deleted={deleted} colSpan={6} query={q} stacked />
            </tbody>
          </ResizableTable>
        </div>
      )}

      {current && !form && (
        <DecisionDetail
          key={current.id}
          projectId={projectId}
          decision={current}
          decisions={rows}
          onOpen={open}
          onEdit={() => setForm({ decision: current, supersedes: null })}
          onReplace={() => setForm({ decision: null, supersedes: current })}
          onDelete={() => void remove(current)}
          onClose={() => open(null)}
        />
      )}
      {form && (
        <DecisionForm
          projectId={projectId}
          decision={form.decision}
          supersedes={form.supersedes}
          decisions={rows}
          meetings={meetings}
          onSaved={(row) => {
            setForm(null);
            // 前の決定の状態も変わるので、一覧ごと読み直す。
            void load().then(() => open(row.id));
          }}
          onClose={() => setForm(null)}
        />
      )}
    </div>
  );
}
