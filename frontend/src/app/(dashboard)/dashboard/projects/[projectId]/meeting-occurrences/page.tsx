'use client';

/**
 * 実会議（議事録）ページ。会議帯(Meeting)の「1回分の開催実体」を管理する。
 * - 会議帯に紐づく開催回が基本。どの会議帯にも属さない単発/例外会議は「会議帯」を未選択で作成できる。
 * - 一覧：開催日・タイトル・会議帯・出典。行クリックで編集モーダル（議事録本文・決定・ネクストアクション）。
 * - CRM から届いた会議も、この画面で手動追加した会議も、同じデータになる。
 */

import { BAR_FIELD, BarAdd, BarSearch } from '@/components/ui/page-bar-tools';
import Link from 'next/link';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import { CalendarRange, CheckCheck, ListTodo, Loader2, Plus, Trash2, X, Save, FileText, ShieldAlert } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { MeetingTranscript } from '@/components/meetings/MeetingTranscript';
import { OccurrenceDocuments } from '@/components/meetings/OccurrenceDocuments';
import { GoogleShareButton } from '@/components/google/GoogleShareGuide';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { EditGate } from '@/components/edit-gate';
import { Card, CardContent } from '@/components/ui/card';
import { useReadOnly } from '@/components/read-only-context';
import { MeetingLinesDialog } from '@/components/decisions/meeting-lines-dialog';
import { MeetingTaskDialog } from '@/components/meetings/meeting-task-dialog';
import { RiskSuggestDialog } from '@/components/risks/risk-suggest-dialog';
import { toDateTimeLocal } from '@/lib/local-date';
import { splitLines } from '@/lib/meeting-lines';
import { cn } from '@/lib/utils';
import { listMeetings, listStakeholders, type Meeting, type Stakeholder } from '@/lib/stakeholders';
import {
  type MeetingOccurrence,
  type MeetingOccurrenceInput,
  listMeetingOccurrences,
  createMeetingOccurrence,
  updateMeetingOccurrence,
  deleteMeetingOccurrence,
} from '@/lib/meeting-occurrences';
import { Field, RecordModal, inputClass, primaryButton, subtleButton, useGuardedClose } from '@/components/records/record-modal';
import { NamesField } from '@/components/ui/name-field';
import { PickField } from '@/components/ui/pick-field';
import { namedOptions } from '@/lib/pick-options';
import { DeletedRows, DeletedToggle, useDeletedItems } from '@/components/known/deleted-filter';
import { listTaskDrafts, type TaskDraftSummary } from '@/lib/meeting-tasks';

interface Draft {
  title: string;
  meetingId: string; // '' = 単発/例外会議
  heldAt: string; // datetime-local 文字列
  attendees: string;
  agenda: string;
  minutes: string;
  decisions: string;
  nextActions: string;
  /** 直した全文。null = 触っていない（保存しても送らない） */
  transcript: string | null;
}

function occToDraft(o: MeetingOccurrence | null): Draft {
  return {
    title: o?.title ?? '',
    meetingId: o?.meetingId ?? '',
    heldAt: toDateTimeLocal(o?.heldAt),
    attendees: o?.attendees ?? '',
    agenda: o?.agenda ?? '',
    minutes: o?.minutes ?? '',
    decisions: o?.decisions ?? '',
    nextActions: o?.nextActions ?? '',
    transcript: null,
  };
}

function draftToInput(d: Draft): MeetingOccurrenceInput {
  const t = (v: string) => {
    const s = v.trim();
    return s === '' ? null : s;
  };
  return {
    title: d.title.trim(),
    meetingId: d.meetingId || null,
    heldAt: d.heldAt ? new Date(d.heldAt).toISOString() : null,
    attendees: t(d.attendees),
    agenda: t(d.agenda),
    minutes: t(d.minutes),
    decisions: t(d.decisions),
    nextActions: t(d.nextActions),
    ...(d.transcript !== null ? { transcript: t(d.transcript) } : {}),
  };
}

/** サイドメニューの「会議別ドキュメント」に、会議が変わったことを知らせる。 */
const tellSidebar = () => window.dispatchEvent(new Event('meeting-docs-changed'));

export default function MeetingOccurrencesPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const deleted = useDeletedItems(projectId, ['meetingOccurrence']);

  const { canEdit } = useReadOnly();
  const [occurrences, setOccurrences] = useState<MeetingOccurrence[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [people, setPeople] = useState<Stakeholder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 検索フィルタ：キーワード（横断）・会議帯・開催日レンジ。
  const [q, setQ] = useKeptState('q', '');
  const [filterMeetingId, setFilterMeetingId] = useKeptState('filterMeetingId', ''); // '' = すべて
  const [from, setFrom] = useKeptState('from', '');
  const [to, setTo] = useKeptState('to', '');
  const hasFilter = q.trim() !== '' || filterMeetingId !== '' || from !== '' || to !== '';

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(occToDraft(null));
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  // この会議から登録したリスクの件数（登録できたことを知らせる）
  const [picked, setPicked] = useState<{ id: string; count: number } | null>(null);
  const editing = occurrences.find((o) => o.id === editId);
  const saved = editing && occToDraft(editing);
  // 決定事項・ネクストアクションを、決定の記録・タスクに変える画面
  const [converting, setConverting] = useState<'decision' | 'task' | 'risk' | 'schedule' | null>(null);

  // 届いた会議から、AI が自動で作ったタスク候補
  const [taskDrafts, setTaskDrafts] = useState<Map<string, TaskDraftSummary>>(new Map());
  const [reviewing, setReviewing] = useState<TaskDraftSummary | null>(null);
  const loadTaskDrafts = useCallback(async () => {
    if (!canEdit) return;
    // 読めなくても、会議の一覧は使える
    const list = await listTaskDrafts(projectId).catch(() => null);
    if (list) setTaskDrafts(new Map(list.map((item) => [item.occurrenceId, item])));
  }, [projectId, canEdit]);
  useEffect(() => { void loadTaskDrafts(); }, [loadTaskDrafts]);
  const drafting = Array.from(taskDrafts.values()).some((item) => item.status === 'PENDING');
  useEffect(() => {
    if (!drafting) return;
    const timer = setInterval(() => void loadTaskDrafts(), 20_000);
    return () => clearInterval(timer);
  }, [drafting, loadTaskDrafts]);

  const spoken = (d: Draft | undefined) => [d?.decisions, d?.nextActions, d?.agenda, d?.minutes].map((t) => t?.trim() ?? '');
  const hasRecord = spoken(draft).some(Boolean) || spoken(saved || undefined).some(Boolean);

  // 会議帯（選択肢）は一度だけ取得。失敗しても一覧は壊さない。
  useEffect(() => {
    let cancelled = false;
    listMeetings(projectId)
      .then((mt) => { if (!cancelled) setMeetings(mt); })
      .catch(() => {});
    listStakeholders(projectId)
      .then((list) => { if (!cancelled) setPeople(list); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [projectId]);

  // 実会議一覧の取得（現在のフィルタで検索）。連打で順序が入れ替わっても最後の結果だけ採用。
  const seq = useRef(0);
  const reloadOccurrences = useCallback(async () => {
    const my = ++seq.current;
    setSearching(true);
    setError(null);
    try {
      const oc = await listMeetingOccurrences(projectId, {
        q,
        meetingId: filterMeetingId || undefined,
        from: from || undefined,
        to: to || undefined,
      });
      if (my === seq.current) setOccurrences(oc);
    } catch (e) {
      if (my === seq.current) setError(e instanceof Error ? e.message : '読込に失敗しました');
    } finally {
      if (my === seq.current) {
        setSearching(false);
        setLoading(false);
      }
    }
  }, [projectId, q, filterMeetingId, from, to]);

  // フィルタ変更で再検索（キーワード連打をデバウンスで束ねる）。
  useEffect(() => {
    const t = setTimeout(() => { void reloadOccurrences(); }, 250);
    return () => clearTimeout(t);
  }, [reloadOccurrences]);

  const clearFilters = () => {
    setQ('');
    setFilterMeetingId('');
    setFrom('');
    setTo('');
  };

  const meetingById = useMemo(() => new Map(meetings.map((m) => [m.id, m])), [meetings]);

  const openCreate = () => {
    setEditId(null);
    setDraft(occToDraft(null));
    setModalError(null);
    setModalOpen(true);
  };
  const openEdit = (o: MeetingOccurrence) => {
    setEditId(o.id);
    setDraft(occToDraft(o));
    setModalError(null);
    setModalOpen(true);
  };
  // ミーティングドキュメントなどから ?id=<実会議> で来たら、その会議を開く（1度だけ）
  const search = useSearchParams();
  const linkedId = search.get('id');
  const openedLink = useRef<string | null>(null);
  useEffect(() => {
    const linked = linkedId !== openedLink.current && occurrences.find((o) => o.id === linkedId);
    if (!linked) return;
    openedLink.current = linkedId;
    openEdit(linked);
  }, [linkedId, occurrences]);

  // タスク管理の「会議のタスク候補」から ?tasks=<実会議> で来たら、その候補を開く（1度だけ）
  const linkedDraftId = search.get('tasks');
  const openedDraft = useRef<string | null>(null);
  useEffect(() => {
    const linked = linkedDraftId !== openedDraft.current && taskDrafts.get(linkedDraftId ?? '');
    if (!linked) return;
    openedDraft.current = linkedDraftId;
    setReviewing(linked);
  }, [linkedDraftId, taskDrafts]);

  const closeModal = () => {
    setModalOpen(false);
    setEditId(null);
  };
  const tryClose = useGuardedClose(modalOpen, draft, closeModal);

  const handleSave = async () => {
    const input = draftToInput(draft);
    if (!input.title) {
      setModalError('タイトルは必須です');
      return;
    }
    setSaving(true);
    setModalError(null);
    try {
      if (editId) await updateMeetingOccurrence(editId, input);
      else await createMeetingOccurrence(projectId, input);
      tellSidebar();
      await reloadOccurrences();
      closeModal();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : '保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (o: MeetingOccurrence) => {
    if (!confirm(`実会議「${o.title || '（無題）'}」を削除しますか？`)) return;
    setError(null);
    try {
      await deleteMeetingOccurrence(o.id);
      tellSidebar();
      await reloadOccurrences();
    } catch (e) {
      setError(e instanceof Error ? e.message : '削除に失敗しました');
    }
  };

  const setF = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  /** 会議マスタに登録したメンバーの名前 */
  const membersOf = (meetingId: string) => {
    const ids = meetingById.get(meetingId)?.stakeholderIds ?? [];
    return people.filter((s) => ids.includes(s.id)).map((s) => s.name).join('、');
  };
  // 出席者を自分で直していなければ、選んだ会議帯のメンバーにする
  const pickMeeting = (meetingId: string) =>
    setDraft((prev) => ({
      ...prev,
      meetingId,
      attendees: !prev.attendees.trim() || prev.attendees === membersOf(prev.meetingId) ? membersOf(meetingId) || prev.attendees : prev.attendees,
    }));

  const fmtDate = (iso: string | null): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="実会議（議事録）"
        description="会議帯（定例など）の1回ごとに、議事録・決定事項・ネクストアクションを記録します。"
        help="会議帯（会議マスタ）は定義、実会議は実際に開催された1回です。単発／例外会議は、会議帯を未選択のまま作成できます。CRM から届いた会議も、同じ一覧に入ります。"
        backHref={`/dashboard/projects/${projectId}/meetings`}
        backLabel="会議マスタへ戻る"
        toolbar={
          <>
            {/* 題名・議事録・全文・決定・ネクストアクション・出席者・アジェンダを横断して探す */}
            <BarSearch label="実会議をキーワードで検索" value={q} onChange={setQ} placeholder="議事録・決定・ネクストアクション・出席者を横断検索" />
            {searching && <Loader2 className="h-4 w-4 animate-spin text-gray-400" aria-label="検索中" />}
          <PickField
            label="絞込対象の会議帯"
            options={namedOptions(meetings)}
            value={filterMeetingId}
            onChange={setFilterMeetingId}
            emptyLabel="会議帯：すべて"
            className="h-8 w-auto max-w-[12rem] text-xs"
          />
          <input
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={BAR_FIELD}
            aria-label="開催日（開始）"
            title="開催日：これ以降"
          />
          <span className="text-xs text-gray-400">〜</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={BAR_FIELD}
            aria-label="開催日（終了）"
            title="開催日：これ以前"
          />
          {hasFilter && (
            <button type="button" onClick={clearFilters} className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-xs text-gray-600 hover:bg-gray-100">
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              クリア
            </button>
          )}
            <GoogleShareButton projectId={projectId} />
          </>
        }
        actions={
          <>
          <BarAdd label="実会議を追加" onClick={openCreate} />
          <HowToPanel
            steps={[
              '会議帯を選択すると定例などに紐付きます。単発／例外会議は未選択のままにします。',
              '議事録本文・決定事項・ネクストアクションを記録します。発言の全文（文字起こし）も、貼り付けかファイルの選択で登録できます。',
              '決定事項の「決定の記録に登録」で、1 行ずつ選択して決定の記録に登録できます。',
              'CRM から届いた会議は、AI がタスク候補を自動で作成します。会議の行の「タスク候補」で内容を確認し、必要なものだけを登録します。',
              '「AIでタスクと日程を作成」で、議事録からタスクを抽出し、マイルストーンや全体の日程を踏まえた開始日と期限の案を作成します。編集して、選択したものだけを登録します。',
              'ネクストアクションの「タスク化」で、1 行ずつ選択してタスクに追加できます。',
            ]}
          />
          </>
        }
      />

      <DeletedToggle deleted={deleted} />
      <EditGate dim={false}>
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
        )}

        <Card className="bg-white border-gray-200">
          <CardContent className="p-0">
            {loading ? (
              <div className="flex items-center justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <ResizableTable tableId="meeting-occurrences" className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-gray-200 bg-gray-50">
                      <th className="w-10 px-2 py-2 text-left text-xs font-medium text-gray-400">#</th>
                      <th className="min-w-[150px] px-3 py-2 text-left text-xs font-semibold text-gray-600">開催日時</th>
                      <th className="min-w-[200px] px-3 py-2 text-left text-xs font-semibold text-gray-600">タイトル</th>
                      <th className="min-w-[140px] px-3 py-2 text-left text-xs font-semibold text-gray-600">会議帯</th>
                      <th className="min-w-[120px] px-3 py-2 text-left text-xs font-semibold text-gray-600">出典</th>
                      <th className="w-12 px-2 py-2" aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {occurrences.map((o, i) => {
                      const series = o.meetingId ? meetingById.get(o.meetingId) : undefined;
                      return (
                        <tr
                          key={o.id}
                          onClick={() => openEdit(o)}
                          className="cursor-pointer border-b border-gray-100 align-top hover:bg-blue-50/40"
                          title="クリックして編集"
                        >
                          <td className="px-2 py-2.5 align-middle text-xs text-gray-400">{i + 1}</td>
                          <td className="px-3 py-2.5 align-middle whitespace-nowrap text-gray-700">{fmtDate(o.heldAt)}</td>
                          <td className="px-3 py-2.5 align-middle">
                            <span className="font-medium text-[#050f3e]">{o.title || '（無題）'}</span>
                            <TaskDraftChip draft={taskDrafts.get(o.id)} onOpen={setReviewing} />
                          </td>
                          <td className="px-3 py-2.5 align-middle">
                            {series ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[11px] text-blue-800">
                                {series.name}
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-[11px] text-gray-500">
                                単発／例外
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-middle text-xs text-gray-500">
                            {o.source || <span className="text-gray-300">—</span>}
                          </td>
                          <td className="px-2 py-2.5 text-center align-middle" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={() => handleDelete(o)}
                              className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
                              title="実会議を削除"
                              aria-label="実会議を削除"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {occurrences.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-4 py-10 text-center text-sm text-gray-400">
                          {hasFilter
                            ? '検索条件に一致する実会議がありません。条件を変更してください。'
                            : (
                              <>
                                まだ実会議がありません。「実会議を追加」から登録するか、
                                <Link href={`/dashboard/projects/${projectId}/integrations#crm`} className="text-blue-700 underline">CRMの顧客・案件を追加</Link>
                                と議事録が届きます。
                              </>
                            )}
                        </td>
                      </tr>
                    )}
                    <DeletedRows deleted={deleted} colSpan={6} query={q} />
                  </tbody>
                </ResizableTable>
              </div>
            )}
            {!loading && (
              <div className="flex items-center justify-between border-t border-gray-100 px-3 py-2">
                <p className="text-xs text-gray-400">
                  {occurrences.length} 件{hasFilter ? '（検索結果）' : ''}
                </p>
                <button
                  type="button"
                  onClick={openCreate}
                  className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700"
                >
                  <Plus className="h-4 w-4" />
                  実会議を追加
                </button>
              </div>
            )}
          </CardContent>
        </Card>

        {modalOpen && (
          <RecordModal
            wide
            title={editId ? `${draft.title || '（無題）'} を編集` : '実会議を追加'}
            icon={<FileText className="h-4 w-4 flex-shrink-0 text-blue-600" />}
            onClose={tryClose}
            footer={
              <>
                {modalError && <p role="alert" className="mr-auto text-sm text-rose-600">{modalError}</p>}
                <button type="button" onClick={tryClose} className={subtleButton}>キャンセル</button>
                <button type="button" onClick={handleSave} disabled={saving} className={primaryButton}>
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  保存
                </button>
              </>
            }
          >
            <Field label="タイトル" required>
              <input
                type="text"
                value={draft.title}
                onChange={(e) => setF('title', e.target.value)}
                placeholder="例：第3回 定例MTG"
                className={inputClass}
              />
            </Field>
            {/* 左 = いつ・だれと・資料、右 = 話した中身。狭い画面では縦に並ぶ */}
            <div className="grid gap-x-6 gap-y-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div className="min-w-0 space-y-3">
                <Field label="会議帯">
                  <PickField
                    label="会議帯"
                    options={meetings.map((m) => ({ value: m.id, label: m.name }))}
                    value={draft.meetingId}
                    onChange={pickMeeting}
                    emptyLabel="（単発／例外会議）"
                  />
                </Field>
                <Field label="開催日時">
                  <input type="datetime-local" value={draft.heldAt} onChange={(e) => setF('heldAt', e.target.value)} className={inputClass} />
                </Field>
                <Field label="出席者">
                  <NamesField projectId={projectId} from="person" label="出席者" value={draft.attendees} onChange={(v) => setF('attendees', v)} />
                </Field>
                <Field label="アジェンダ">
                  <textarea value={draft.agenda} onChange={(e) => setF('agenda', e.target.value)} rows={3} className={`${inputClass} resize-y`} />
                </Field>
                {editId && saved && (
                  <OccurrenceDocuments projectId={projectId} occurrenceId={editId} meetingId={saved.meetingId || null} />
                )}
              </div>
              <div className="min-w-0 space-y-3">
                <div>
                  <Field label="議事録本文">
                    <textarea
                      value={draft.minutes}
                      onChange={(e) => setF('minutes', e.target.value)}
                      rows={10}
                      placeholder="議論の内容・経緯"
                      className={`${inputClass} resize-y`}
                    />
                  </Field>
                  {/* 保存した文を AI が読むので、直している途中は使えない */}
                  <ConvertButton text={draft.minutes} saved={!!saved && saved.minutes === draft.minutes} onClick={() => setConverting('risk')}>
                    <ShieldAlert className="h-3.5 w-3.5" />
                    リスクを抽出
                  </ConvertButton>
                  {picked && picked.id === editId && (
                    <p role="status" className="mt-1 text-xs text-emerald-700">
                      {picked.count}件を「リスクマネジメント」に登録しました。
                    </p>
                  )}
                </div>
                <div>
                  <p className="mb-1 text-xs font-medium text-gray-600">全文（文字起こし）</p>
                  <MeetingTranscript
                    key={editId ?? 'new'}
                    occurrenceId={editId}
                    hasTranscript={!!editing?.hasTranscript}
                    canEdit={canEdit}
                    boxed
                    onDraft={(text) => setF('transcript', text)}
                  />
                </div>
                <div>
                  <Field label="決定事項">
                    <textarea value={draft.decisions} onChange={(e) => setF('decisions', e.target.value)} rows={3} className={`${inputClass} resize-y`} />
                  </Field>
                  <ConvertButton text={draft.decisions} saved={!!editId} onClick={() => setConverting('decision')}>
                    <CheckCheck className="h-3.5 w-3.5" />
                    決定の記録に登録
                  </ConvertButton>
                </div>
                <div>
                  <Field label="ネクストアクション（タスク化の元）">
                    <textarea
                      value={draft.nextActions}
                      onChange={(e) => setF('nextActions', e.target.value)}
                      rows={3}
                      placeholder="担当・期限付きで箇条書き"
                      className={`${inputClass} resize-y`}
                    />
                  </Field>
                  <div className="flex flex-wrap items-center gap-x-4">
                    <ConvertButton text={draft.nextActions} saved={!!editId} onClick={() => setConverting('task')}>
                      <ListTodo className="h-3.5 w-3.5" />
                      タスク化
                    </ConvertButton>
                    {/* 保存した記録を AI が読む。ネクストアクションが空でも、議事録から取り出せる */}
                    <ConvertButton
                      strong
                      text={hasRecord ? 'x' : ''}
                      saved={!!saved && spoken(saved).join('\n') === spoken(draft).join('\n')}
                      onClick={() => setConverting('schedule')}
                    >
                      <CalendarRange className="h-3.5 w-3.5" />
                      AIでタスクと日程を作成
                    </ConvertButton>
                  </div>
                </div>
              </div>
            </div>
          </RecordModal>
        )}
        {converting === 'risk' && editId && (
          <RiskSuggestDialog
            projectId={projectId}
            meeting={{ id: editId, title: draft.title, heldAt: draft.heldAt || null }}
            onRegistered={(count) => setPicked({ id: editId, count })}
            onClose={() => setConverting(null)}
          />
        )}
        {converting === 'schedule' && editId && (
          <MeetingTaskDialog
            projectId={projectId}
            meeting={{ id: editId, title: draft.title, heldAt: draft.heldAt || null }}
            stored={taskDrafts.get(editId)}
            onReviewed={() => void loadTaskDrafts()}
            onClose={() => setConverting(null)}
          />
        )}
        {reviewing && (
          <MeetingTaskDialog
            projectId={projectId}
            meeting={{ id: reviewing.occurrenceId, title: reviewing.title, heldAt: reviewing.heldAt }}
            stored={reviewing}
            onReviewed={() => void loadTaskDrafts()}
            onClose={() => setReviewing(null)}
          />
        )}
        {(converting === 'decision' || converting === 'task') && editId && (
          <MeetingLinesDialog
            mode={converting}
            projectId={projectId}
            meeting={{ id: editId, title: draft.title, heldAt: draft.heldAt || null }}
            text={converting === 'decision' ? draft.decisions : draft.nextActions}
            onClose={() => setConverting(null)}
          />
        )}
      </EditGate>
    </div>
  );
}

const CHIP = 'ml-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium';

/** 自動で作ったタスク候補の印。押すと、会議を開かずに候補だけを確認できる。 */
function TaskDraftChip({ draft, onOpen }: { draft: TaskDraftSummary | undefined; onOpen: (draft: TaskDraftSummary) => void }) {
  if (draft?.status === 'PENDING') {
    return (
      <span className={cn(CHIP, 'bg-gray-100 text-gray-600')}>
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
        タスク候補を作成中
      </span>
    );
  }
  const failed = draft?.status === 'FAILED';
  if (!draft || (!failed && (draft.status !== 'READY' || draft.count === 0))) return null;
  return (
    <button
      type="button"
      title={failed ? (draft.error ?? undefined) : undefined}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(draft);
      }}
      className={cn(CHIP, failed ? 'bg-amber-100 text-amber-900 hover:bg-amber-200' : 'bg-blue-700 text-white hover:bg-blue-800')}
    >
      <ListTodo className="h-3 w-3" aria-hidden="true" />
      {failed ? 'タスク候補の作成失敗' : `タスク候補 ${draft.count}件`}
    </button>
  );
}

/** 書いてある文を 1 行ずつ変えるボタン。会議と結ぶため、保存した会議だけで使える。 */
function ConvertButton({ text, saved, strong, onClick, children }: { text: string; saved: boolean; strong?: boolean; onClick: () => void; children: React.ReactNode }) {
  const { canEdit } = useReadOnly();
  if (!canEdit || splitLines(text).length === 0) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!saved}
      title={saved ? undefined : '会議の保存後に利用できます'}
      className={cn(
        'mt-1 inline-flex items-center gap-1 text-xs font-medium',
        strong
          ? 'rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-blue-800 hover:bg-blue-100 disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400'
          : 'text-blue-700 hover:underline disabled:text-gray-400 disabled:no-underline',
      )}
    >
      {children}
    </button>
  );
}
