'use client';

/**
 * 確認事項・ご意見。こちらから聞くこと（質問・資料の依頼・決めてほしいこと）と、
 * もらったこと（ご意見・要望）を 1 つの表で持つ。状態と回答は一覧でそのまま書ける。
 */

import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import { AlarmClock, ClipboardPaste, FileSpreadsheet, Loader2, Mail, Plus, Search, X } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { PickField } from '@/components/ui/pick-field';
import { textOptions } from '@/lib/pick-options';
import { SortableTh } from '@/components/ui/sortable-th';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import { useReadOnly } from '@/components/read-only-context';
import { ErrorNote, subtleButton } from '@/components/records/record-modal';
import { InquiryDialog } from '@/components/inquiries/inquiry-dialog';
import { InquiryMailDialog } from '@/components/inquiries/inquiry-mail-dialog';
import { InquiryPasteDialog } from '@/components/inquiries/inquiry-paste-dialog';
import { InquiryRow } from '@/components/inquiries/inquiry-row';
import { toast } from '@/components/ui/use-toast';
import { useTableSort } from '@/lib/use-table-sort';
import { cn } from '@/lib/utils';
import { decisionApi } from '@/lib/decisions';
import { feedbackSheet, inquirySheet } from '@/lib/inquiry-share';
import {
  EMPTY_FILTER, INQUIRY_KINDS, INQUIRY_STATUSES, KIND_META, PRIORITY_META, STATUS_META,
  countBy, inquiryApi, isOverdue, matchesFilter, statusLabel,
  type Inquiry, type InquiryFilter, type InquiryInput, type InquiryPriority,
} from '@/lib/inquiries';
import { localDateString } from '@/lib/local-date';
import { listMeetingOccurrences, type MeetingOccurrence } from '@/lib/meeting-occurrences';
import { requestJson } from '@/lib/record-fields';
import { listStakeholders, type Stakeholder } from '@/lib/stakeholders';
import { downloadXlsx } from '@/lib/xlsx-lite';

const SORT_BY: Record<string, (r: Inquiry) => string | number | null> = {
  ref: (r) => r.externalRef,
  kind: (r) => INQUIRY_KINDS.indexOf(r.kind),
  title: (r) => r.title,
  who: (r) => [r.department, r.person].filter(Boolean).join(' '),
  priority: (r) => PRIORITY_META[r.priority].rank,
  dueDate: (r) => r.dueDate,
  status: (r) => INQUIRY_STATUSES.indexOf(r.status),
};
const DEPARTMENTS_SHOWN = 8;
const selectClass = 'rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';
const chipClass = (active: boolean) =>
  cn(
    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
    active ? 'border-[#050f3e] bg-[#050f3e] text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50',
  );

type Dialog = { type: 'edit'; row: Inquiry | null } | { type: 'paste' } | { type: 'mail' } | null;

const uniq = (values: (string | null | undefined)[]) => Array.from(new Set(values.filter((v): v is string => !!v))).sort((a, b) => a.localeCompare(b, 'ja'));

export default function InquiriesPage() {
  const projectId = useParams().projectId as string;
  const openId = useSearchParams().get('id');
  const { canEdit } = useReadOnly();
  const today = localDateString();

  const [rows, setRows] = useState<Inquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilterState] = useKeptState<InquiryFilter>('filter', EMPTY_FILTER);
  // 直したばかりの行。絞り込みから外れても、条件を変えるまでは消さない。
  const [edited, setEdited] = useState<Set<string>>(new Set());
  const [allDepartments, setAllDepartments] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [meetings, setMeetings] = useState<MeetingOccurrence[]>([]);
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);

  const load = useCallback(async () => {
    try {
      setRows(await inquiryApi.list(projectId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読み込めませんでした');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
    // 選ぶための一覧。読めなくても、この画面は使える。
    listMeetingOccurrences(projectId).then(setMeetings, () => undefined);
    listStakeholders(projectId).then(setStakeholders, () => undefined);
  }, [load, projectId]);

  // ほかの画面からのリンク（?id=）で、その 1 件を開く。
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!openId || opened.current === openId || loading) return;
    opened.current = openId;
    const row = rows.find((r) => r.id === openId);
    if (row) setDialog({ type: 'edit', row });
    else setError('お探しの確認事項は見つかりませんでした。消された可能性があります');
  }, [openId, loading, rows]);

  const setFilter = useCallback((patch: Partial<InquiryFilter>) => {
    setFilterState((f) => ({ ...f, ...patch }));
    setEdited(new Set());
  }, []);
  const filtered = JSON.stringify({ ...filter, kind: '' }) !== JSON.stringify(EMPTY_FILTER);

  const visible = useMemo(
    () => rows.filter((r) => matchesFilter(r, filter, today) || (edited.has(r.id) && (!filter.kind || r.kind === filter.kind))),
    [rows, filter, edited, today],
  );
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(visible, SORT_BY);

  // 件数は、その項目以外の絞り込みを当てた中で数える。
  const statusCounts = useMemo(() => countBy(rows.filter((r) => matchesFilter(r, { ...filter, status: '' }, today)), (r) => r.status), [rows, filter, today]);
  const departmentCounts = useMemo(
    () => countBy(rows.filter((r) => matchesFilter(r, { ...filter, department: null, person: null }, today)), (r) => r.department ?? ''),
    [rows, filter, today],
  );
  const overdueCount = useMemo(() => rows.filter((r) => matchesFilter(r, { ...filter, overdue: true }, today)).length, [rows, filter, today]);
  const people = useMemo(
    () => uniq(rows.filter((r) => filter.department === null || (r.department ?? '') === filter.department).map((r) => r.person)),
    [rows, filter.department],
  );

  const replaceRow = useCallback((next: Inquiry) => {
    setRows((prev) => (prev.some((r) => r.id === next.id) ? prev.map((r) => (r.id === next.id ? next : r)) : [...prev, next]));
    setEdited((prev) => new Set(prev).add(next.id));
  }, []);

  const patch = useCallback(async (row: Inquiry, input: InquiryInput) => {
    try {
      replaceRow(await inquiryApi.update(row.id, input));
      setError(null);
    } catch (e) {
      setError(`「${row.title}」を保存できませんでした: ${e instanceof Error ? e.message : ''}`);
    }
  }, [replaceRow]);

  const decide = useCallback(async (row: Inquiry) => {
    try {
      const { id, title } = await decisionApi.create(projectId, { inquiryId: row.id });
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, decisions: [{ id, title }] } : r)));
      setError(null);
      toast({ title: '決定の記録を作りました', description: `「${title}」。題名や理由は、決定の記録で直せます。` });
    } catch (e) {
      setError(e instanceof Error ? e.message : '決定の記録を作れませんでした');
    }
  }, [projectId]);

  const remove = useCallback(async (row: Inquiry) => {
    if (!confirm(`「${row.title}」を削除しますか？`)) return;
    try {
      await inquiryApi.remove(row.id);
      setRows((prev) => prev.filter((r) => r.id !== row.id));
      setDialog(null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : '削除できませんでした');
    }
  }, []);

  const open = useCallback((row: Inquiry) => setDialog({ type: 'edit', row }), []);

  const exportExcel = async () => {
    if (filter.kind !== 'FEEDBACK') {
      downloadXlsx(`確認事項・ご意見_${today}`, inquirySheet(sorted));
      return;
    }
    const projectName = await requestJson<{ name?: string }>('GET', `/projects/${projectId}`).then((p) => p.name ?? '', () => '');
    downloadXlsx(`ご意見の対応表_${today}`, feedbackSheet(sorted, { projectName, today }));
  };

  const th = (label: string, key: string, className = '') => (
    <SortableTh label={label} sortKey={key} current={sortKey} dir={sortDir} onToggle={toggleSort} className={cn('whitespace-nowrap bg-gray-50 px-2 text-left text-xs font-semibold text-gray-600', className)} />
  );
  const shownDepartments = allDepartments ? departmentCounts : departmentCounts.slice(0, DEPARTMENTS_SHOWN);

  return (
    <div className="space-y-4">
      <PageHeader
        title="確認事項・ご意見"
        description="お客様や関係者に聞くことと、もらったご意見をまとめて管理します。"
        help="質問・資料の依頼・決めてほしいことと、ご意見・要望を 1 つの表で持ちます。状態と回答は一覧でそのまま書けます。回答は「決定の記録」に残せます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <HowToPanel
              steps={[
                '「追加」で 1 件ずつ、「まとめて追加」で Excel や CSV の表から足します。',
                '上のタブで、質問・資料の依頼・決めてほしいこと・ご意見を切り替えます。',
                '状態や部署の件数を押すと、その件だけに絞れます。',
                '状態と回答は、一覧でそのまま書けます。欄の外を押すと保存されます。',
                '「メールに貼る文」で、相手ごとの文を作ってコピーします。メールは送られません。',
                '回答が決まりごとになったら「決定の記録にする」を押します。',
                'ご意見のタブで「Excel」を押すと、お客様に見せる対応表になります。',
              ]}
            />
            <FeatureSectionIo projectId={projectId} sectionKey="inquiries" label="確認事項・ご意見" canEdit={canEdit} onDone={() => void load()} />
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="種類">
        {(['', ...INQUIRY_KINDS] as const).map((k) => (
          <button
            key={k || 'all'}
            type="button"
            role="tab"
            aria-selected={filter.kind === k}
            onClick={() => setFilter({ kind: k })}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              filter.kind === k ? 'bg-primary text-white' : 'border border-gray-200 bg-white text-gray-600 hover:bg-gray-50',
            )}
          >
            {k ? KIND_META[k].label : 'すべて'}
            <span className="ml-1.5 text-xs opacity-70">{k ? rows.filter((r) => r.kind === k).length : rows.length}</span>
          </button>
        ))}
      </div>

      <div className="space-y-2 rounded-lg border border-gray-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="search"
              value={filter.q}
              onChange={(e) => setFilter({ q: e.target.value })}
              placeholder="題名・回答・相手・番号で検索"
              aria-label="検索"
              className={cn(selectClass, 'w-full pl-8')}
            />
          </div>
          <PickField label="絞り込む相手" options={textOptions(people)} value={filter.person ?? ''} onChange={(person) => setFilter({ person: person || null })} emptyLabel="相手：すべて" className="w-auto max-w-[14rem]" />
          <select value={filter.priority} onChange={(e) => setFilter({ priority: e.target.value as InquiryPriority | '' })} aria-label="優先度で絞る" className={selectClass}>
            <option value="">優先度：すべて</option>
            {(Object.keys(PRIORITY_META) as InquiryPriority[]).map((p) => <option key={p} value={p}>{PRIORITY_META[p].label}</option>)}
          </select>
          <button type="button" aria-pressed={filter.overdue} onClick={() => setFilter({ overdue: !filter.overdue })} className={cn(chipClass(filter.overdue), 'py-1.5', !filter.overdue && overdueCount > 0 && 'border-red-200 text-red-600')}>
            <AlarmClock className="h-3.5 w-3.5" />
            期限切れ {overdueCount}
          </button>
          {filtered && (
            <button type="button" onClick={() => setFilter({ ...EMPTY_FILTER, kind: filter.kind })} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-gray-500 hover:bg-gray-100">
              <X className="h-3.5 w-3.5" />
              クリア
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="状態別の件数">
          <span className="w-10 text-xs text-gray-400">状態</span>
          {INQUIRY_STATUSES.map((s) => {
            const count = statusCounts.find((c) => c.key === s)?.total ?? 0;
            if (count === 0 && filter.status !== s) return null;
            return (
              <button key={s} type="button" aria-pressed={filter.status === s} onClick={() => setFilter({ status: filter.status === s ? '' : s })} className={cn(chipClass(filter.status === s), filter.status !== s && STATUS_META[s].className)}>
                {/* ご意見の「未対応」と質問の「未送付」は同じ状態なので、混ざるときは両方の名前を出す */}
                {s === 'DRAFT' && !filter.kind && rows.some((r) => r.kind === 'FEEDBACK') ? '未送付・未対応' : statusLabel(s, filter.kind || null)} <b>{count}</b>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="部署別の件数">
          <span className="w-10 text-xs text-gray-400">部署</span>
          {shownDepartments.map(({ key, total, open: left }) => (
            <button key={key} type="button" aria-pressed={filter.department === key} onClick={() => setFilter({ department: filter.department === key ? null : key, person: null })} title={`全 ${total} 件のうち、残り ${left} 件`} className={chipClass(filter.department === key)}>
              {key || '未設定'} <b>{total}</b>
              {left > 0 && <span className="opacity-70">残り{left}</span>}
            </button>
          ))}
          {departmentCounts.length > DEPARTMENTS_SHOWN && (
            <button type="button" onClick={() => setAllDepartments((v) => !v)} className="px-1 text-xs text-blue-600 hover:underline">
              {allDepartments ? '少なく表示' : `ほか ${departmentCounts.length - DEPARTMENTS_SHOWN} 部署`}
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-gray-500" aria-live="polite">
          {visible.length === rows.length ? `${rows.length} 件` : `${rows.length} 件中 ${visible.length} 件を表示`}
        </p>
        <button type="button" onClick={() => setDialog({ type: 'mail' })} className={subtleButton}>
          <Mail className="h-4 w-4" />
          メールに貼る文
        </button>
        <button type="button" onClick={() => void exportExcel()} disabled={visible.length === 0} className={subtleButton} title={filter.kind === 'FEEDBACK' ? 'お客様に見せる対応表を、いま見えている内容で書き出します' : 'いま見えている内容を書き出します'}>
          <FileSpreadsheet className="h-4 w-4" />
          {filter.kind === 'FEEDBACK' ? 'Excel（対応表）' : 'Excel'}
        </button>
        {canEdit && (
          <>
            <button type="button" onClick={() => setDialog({ type: 'paste' })} className={subtleButton}>
              <ClipboardPaste className="h-4 w-4" />
              まとめて追加
            </button>
            <button type="button" onClick={() => setDialog({ type: 'edit', row: null })} className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
              <Plus className="h-4 w-4" />
              追加
            </button>
          </>
        )}
      </div>

      <ErrorNote>{error}</ErrorNote>

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white md:max-h-[calc(100vh-8rem)] md:overflow-auto">
          <ResizableTable tableId="inquiries" className="block w-full border-collapse text-sm md:table md:min-w-[1080px] md:table-fixed">
            <thead className="sticky top-0 z-10 hidden md:table-header-group">
              <tr className="shadow-[inset_0_-1px_0_#e5e7eb]">
                {th('番号', 'ref', 'w-[4.5rem]')}
                {th('種類', 'kind', 'w-[7.75rem]')}
                {th('内容', 'title')}
                {th('相手', 'who', 'w-[7.5rem]')}
                {th('優先度', 'priority', 'w-[4.75rem]')}
                {th('期限', 'dueDate', 'w-[7rem]')}
                {th('状態', 'status', 'w-[7.25rem]')}
                <th className="w-[14rem] bg-gray-50 px-2 py-2 text-left text-xs font-semibold text-gray-600">回答・対応</th>
                <th className="w-10 bg-gray-50" aria-label="操作" />
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {sorted.map((row, i) => (
                <InquiryRow key={row.id} row={row} index={i + 1} projectId={projectId} today={today} canEdit={canEdit} onOpen={open} onPatch={patch} onDecide={decide} onDelete={remove} />
              ))}
              {visible.length === 0 && (
                <tr className="block md:table-row">
                  <td colSpan={9} className="block px-4 py-10 text-center text-sm text-gray-400 md:table-cell">
                    {rows.length > 0 ? '条件に合うものがありません。絞り込みを変えてください。' : error ? '' : canEdit ? 'まだありません。「追加」か「まとめて追加」から始めましょう。' : 'まだありません。'}
                  </td>
                </tr>
              )}
            </tbody>
          </ResizableTable>
        </div>
      )}

      {dialog?.type === 'edit' && (
        <InquiryDialog
          projectId={projectId}
          inquiry={dialog.row}
          defaultKind={filter.kind || 'QUESTION'}
          meetings={meetings}
          stakeholders={stakeholders}
          words={{
            department: uniq(rows.map((r) => r.department)),
            person: uniq([...rows.map((r) => r.person), ...stakeholders.map((s) => s.name)]),
            category: uniq(rows.map((r) => r.category)),
          }}
          onSaved={(row) => { replaceRow(row); setDialog(null); }}
          onDelete={(row) => void remove(row)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === 'paste' && (
        <InquiryPasteDialog projectId={projectId} existing={rows} defaultKind={filter.kind || 'QUESTION'} onDone={() => void load()} onClose={() => setDialog(null)} />
      )}
      {dialog?.type === 'mail' && (
        <InquiryMailDialog
          rows={sorted}
          onMarkWaiting={async (list) => { for (const row of list) await patch(row, { status: 'WAITING' }); }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
