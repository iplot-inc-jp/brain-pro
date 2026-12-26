'use client';

/**
 * ミーティングドキュメント ページ。会議ごとに資料を置く。
 * FILE       = アップロードしたファイル（PDF・PowerPoint・Excel など）。
 * GOOGLE_DOC = Google の URL。
 * INTERNAL   = アプリの中で書くメモ（Liveblocks(Yjs)+Tiptap のリアルタイム共同編集）。
 * 左 = 会議のフォルダと資料の一覧。右 = 選んだ資料（window 依存の MeetingDocPane は ssr:false で動的読込）。
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CanvasPage } from '@/components/ui/canvas-page';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { useReadOnly } from '@/components/read-only-context';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import {
  Loader2,
  Plus,
  Trash2,
  FileText,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  HardDrive,
  Search,
} from 'lucide-react';
import { AddMeetingDocumentsDialog, occurrenceLabel } from '@/components/meetings/AddMeetingDocumentsDialog';
import { MeetingFilePane } from '@/components/meetings/MeetingFilePane';
import {
  meetingDocumentApi,
  uploadMeetingFiles,
  type MeetingDocument,
  type MeetingDocumentKind,
  type GoogleTabs,
} from '@/lib/meeting-documents';
import { listMeetingOccurrences, type MeetingOccurrence } from '@/lib/meeting-occurrences';
import { listMeetings, type Meeting } from '@/lib/stakeholders';

// MeetingDocPane は window 依存（Liveblocks/Tiptap）なので ssr:false で動的読込（このページ専用）。
const MeetingDocPane = dynamic(() => import('./_components/MeetingDocPane'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-white">
      <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
    </div>
  ),
});

const BADGE: Record<MeetingDocumentKind, string> = {
  FILE: 'border-amber-200 bg-amber-50 text-amber-800',
  GOOGLE_DOC: 'border-blue-200 bg-blue-50 text-blue-700',
  INTERNAL: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

/** 資料の種類。ファイルは拡張子で見分けられるようにする。 */
function KindBadge({ doc }: { doc: MeetingDocument }) {
  const extension = doc.file?.filename.includes('.') ? doc.file.filename.split('.').pop()!.slice(0, 4).toUpperCase() : 'ファイル';
  return (
    <span className={cn('flex-shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium', BADGE[doc.kind])}>
      {doc.kind === 'FILE' ? extension : doc.kind === 'GOOGLE_DOC' ? 'Google' : 'メモ'}
    </span>
  );
}

// タブが多いとき（シート数の多いスプレッドシート等）に検索ボックスを出す閾値。
const GOOGLE_TAB_SEARCH_MIN = 6;

/**
 * Google 側タブの一覧（第3階層）。Docs のタブ / Sheets のシートをぶら下げる。
 * クリックで対象ドキュメントを選択しつつ ?gtab= を切り替える。多数なら名前で絞り込み可能。
 */
function DocTabList({
  docId,
  googleTabs,
  activeGtab,
  onSelectTab,
}: {
  docId: string;
  googleTabs: GoogleTabs;
  activeGtab: string | null;
  onSelectTab: (docId: string, tabId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const sorted = useMemo(
    () => [...googleTabs.tabs].sort((a, b) => a.index - b.index),
    [googleTabs.tabs],
  );
  const q = query.trim().toLowerCase();
  const filtered = q ? sorted.filter((t) => t.title.toLowerCase().includes(q)) : sorted;
  const isSheet = googleTabs.kind === 'spreadsheet';

  return (
    <div className="ml-4 mt-0.5 space-y-0.5 border-l border-gray-100 pl-1.5">
      {sorted.length >= GOOGLE_TAB_SEARCH_MIN && (
        <div className="flex items-center gap-1 px-1 py-0.5">
          <Search className="h-3 w-3 flex-shrink-0 text-gray-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isSheet ? 'シートを検索' : 'タブを検索'}
            className="w-full min-w-0 rounded border border-gray-200 bg-white px-1.5 py-0.5 text-[11px] text-gray-700 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        </div>
      )}
      {filtered.length === 0 ? (
        <div className="px-2 py-1 text-[11px] text-gray-400">
          （該当する{isSheet ? 'シート' : 'タブ'}がありません）
        </div>
      ) : (
        filtered.map((t) => {
          const active = activeGtab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => onSelectTab(docId, t.id)}
              title={t.title || '（無題のタブ）'}
              // Docs のタブは入れ子（level）に応じてインデント。
              style={{ paddingLeft: `${8 + t.level * 12}px` }}
              className={cn(
                'block w-full truncate rounded-md py-1 pr-2 text-left text-[11px] transition-colors',
                active
                  ? 'bg-blue-50 font-medium text-blue-700'
                  : 'text-gray-500 hover:bg-gray-50 hover:text-gray-700',
              )}
            >
              {t.title || '（無題のタブ）'}
            </button>
          );
        })
      )}
    </div>
  );
}

/**
 * 1ドキュメント行。GOOGLE_DOC は Google 側のタブ（Docs のタブ / Sheets のシート）を
 * 第3階層としてぶら下げる。展開時にキャッシュが無ければ一度だけ Google から取得する。
 */
function DocRow({
  doc,
  heldOn,
  selectedId,
  activeGtab,
  canEdit,
  onSelectDoc,
  onSelectTab,
  onDelete,
}: {
  doc: MeetingDocument;
  /** 開催回の日付（「12/10」など）。 */
  heldOn: string | null;
  selectedId: string | null;
  activeGtab: string | null;
  canEdit: boolean;
  onSelectDoc: (id: string) => void;
  onSelectTab: (docId: string, tabId: string) => void;
  onDelete: (id: string) => void;
}) {
  const isGoogle = doc.kind === 'GOOGLE_DOC';
  const isSelected = doc.id === selectedId;
  const [open, setOpen] = useState(isSelected);
  // キャッシュ未取得のドキュメントを展開したときの遅延取得結果（一覧の再取得を待たず即表示）。
  const [fetched, setFetched] = useState<GoogleTabs | null>(null);
  const [loading, setLoading] = useState(false);
  const failedRef = useRef(false);
  // 多重取得ガードは ref で行う（loading を effect 依存に入れると取得結果が捨てられる）。
  const inFlightRef = useRef(false);
  // 一覧のキャッシュを優先し、遅延取得の結果はその繋ぎに使う。
  const tabs = doc.googleTabs ?? fetched;

  // 選択中ドキュメントはタブを自動展開（今開いている場所を辿れるように）。
  useEffect(() => {
    if (isSelected) setOpen(true);
  }, [isSelected]);

  // 展開時にキャッシュが無ければ一度だけ Google から取得（失敗してもリトライループしない）。
  useEffect(() => {
    if (!isGoogle || !open || tabs || inFlightRef.current || failedRef.current) return;
    let cancelled = false;
    inFlightRef.current = true;
    setLoading(true);
    meetingDocumentApi
      .refreshGoogleTabs(doc.id)
      .then((updated) => {
        if (!cancelled) setFetched(updated.googleTabs ?? { kind: 'other', tabs: [] });
      })
      .catch(() => {
        // 未連携・共有漏れ等。黙って畳む（ページ右側で案内される）。
        failedRef.current = true;
        if (!cancelled) setFetched({ kind: 'other', tabs: [] });
      })
      .finally(() => {
        inFlightRef.current = false;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isGoogle, open, tabs, doc.id]);

  const hasTabs = isGoogle && !!tabs && tabs.kind !== 'other' && tabs.tabs.length > 0;
  // キャッシュ取得前でも Google ドキュメントには展開ボタンを出す（開いた時に取得）。
  const showChevron = isGoogle && (hasTabs || !tabs);

  return (
    <li>
      <div
        className={cn(
          'group flex items-center gap-1.5 rounded-md px-2 py-1 text-sm',
          isSelected ? 'bg-blue-50 text-blue-700' : 'hover:bg-gray-50',
        )}
      >
        <KindBadge doc={doc} />
        <button
          className="min-w-0 flex-1 truncate text-left"
          onClick={() => onSelectDoc(doc.id)}
          title={doc.title || '無題のドキュメント'}
        >
          {doc.title || '無題のドキュメント'}
        </button>
        {heldOn && <span className="flex-shrink-0 text-[11px] tabular-nums text-gray-500">{heldOn}</span>}
        {showChevron && (
          <button
            onClick={() => setOpen((v) => !v)}
            title={open ? 'タブを閉じる' : 'タブを表示'}
            className="flex-shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
          >
            {loading ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : open ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </button>
        )}
        {canEdit && (
          <button
            className="flex-shrink-0 text-gray-400 opacity-0 transition-opacity hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            onClick={() => onDelete(doc.id)}
            aria-label={`「${doc.title || '無題のドキュメント'}」を削除`}
            title="削除"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {open && hasTabs && tabs && (
        <DocTabList
          docId={doc.id}
          googleTabs={tabs}
          activeGtab={isSelected ? activeGtab : null}
          onSelectTab={onSelectTab}
        />
      )}
    </li>
  );
}

export default function MeetingDocumentsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();
  const { toast } = useToast();
  const showError = useCallback(
    (title: string) => toast({ variant: 'destructive', title }),
    [toast],
  );

  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [documents, setDocuments] = useState<MeetingDocument[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);

  // 資料を足す画面。meetingId = はじめに選んでおく会議
  const [adding, setAdding] = useState<{ meetingId?: string } | null>(null);
  const [occurrences, setOccurrences] = useState<MeetingOccurrence[]>([]);
  // フォルダへ直接落としたファイルを入れている会議
  const [dropping, setDropping] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  // スマホでは、一覧と資料を切り替えて見せる
  const [readingOnPhone, setReadingOnPhone] = useState(false);

  // 折りたたみ状態（会議ID→折りたたみ中なら true）。既定は展開。
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  // 選択ドキュメントのタイトル編集ドラフト。
  const [titleDraft, setTitleDraft] = useState('');

  // 会議一覧 + ドキュメント一覧をまとめて取得。
  const loadList = useCallback(
    async (selectAfter?: string) => {
      setLoadingList(true);
      setListError(null);
      try {
        const [mtgs, docs, occs] = await Promise.all([
          listMeetings(projectId),
          meetingDocumentApi.list(projectId),
          // 開催日は、取れなくても資料は見られる
          listMeetingOccurrences(projectId).catch(() => []),
        ]);
        setMeetings(mtgs);
        setOccurrences(occs);
        setDocuments(docs);
        setSelectedId((prev) => {
          if (selectAfter) return selectAfter;
          if (prev && docs.some((d) => d.id === prev)) return prev;
          return docs[0]?.id ?? null;
        });
      } catch (e) {
        setListError(e instanceof Error ? e.message : '読み込みに失敗しました');
      } finally {
        setLoadingList(false);
      }
    },
    [projectId],
  );

  // 左サイドバーの「会議別ドキュメント」ツリーへ変更を通知し、即時に再取得させる
  // （ダッシュボードレイアウトは画面遷移で再マウントされず、自前では更新されないため）。
  const broadcastDocsChanged = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('meeting-docs-changed'));
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // 左サイドメニューの「会議別ドキュメント」からの遷移（?doc=<id>）で該当ドキュメントを選択。
  const searchParams = useSearchParams();
  const router = useRouter();
  const docParam = searchParams.get('doc');
  useEffect(() => {
    if (docParam && documents.some((d) => d.id === docParam)) {
      setSelectedId(docParam);
      setReadingOnPhone(true);
    }
  }, [docParam, documents]);

  // Google タブ（?gtab=<tabId|gid>）。URL の doc と選択中ドキュメントが一致するときだけ有効
  // （ページ内リストでの選択切替は URL を書き換えないため、他ドキュメントの gtab を誤適用しない）。
  const gtabParam = searchParams.get('gtab');
  const gtab = docParam && docParam === selectedId ? gtabParam : null;

  // ペインのタブバー/サイドメニューから Google タブを切り替える（URL を正として同期する）。
  const handleSelectTab = useCallback(
    (tabId: string) => {
      if (!selectedId) return;
      router.replace(
        `/dashboard/projects/${projectId}/meeting-documents?doc=${selectedId}&gtab=${encodeURIComponent(tabId)}`,
        { scroll: false },
      );
    },
    [router, projectId, selectedId],
  );

  // 左リストの第3階層（Google タブ/シート）クリック：対象ドキュメントを選択しつつ ?gtab= を切替。
  // selectedId 更新のタイミングに依存しないよう docId を直接 URL に載せる。
  const handleSelectDocTab = useCallback(
    (docId: string, tabId: string) => {
      setSelectedId(docId);
      router.replace(
        `/dashboard/projects/${projectId}/meeting-documents?doc=${docId}&gtab=${encodeURIComponent(tabId)}`,
        { scroll: false },
      );
    },
    [router, projectId],
  );

  // 会議を order→name でソート。
  const sortedMeetings = useMemo(
    () =>
      [...meetings].sort(
        (a, b) => a.order - b.order || a.name.localeCompare(b.name, 'ja'),
      ),
    [meetings],
  );

  const occurrenceById = useMemo(
    () => Object.fromEntries(occurrences.map((o) => [o.id, o])) as Record<string, MeetingOccurrence | undefined>,
    [occurrences],
  );

  // 会議ID → ドキュメント配列。開催回の新しい順、開催回の無いものはその下。
  const docsByMeeting = useMemo(() => {
    const map = new Map<string, MeetingDocument[]>();
    const heldAt = (d: MeetingDocument) => (d.occurrenceId && occurrenceById[d.occurrenceId]?.heldAt) || '';
    for (const d of documents) {
      const arr = map.get(d.meetingId);
      if (arr) arr.push(d);
      else map.set(d.meetingId, [d]);
    }
    map.forEach((arr) =>
      arr.sort(
        (a, b) =>
          heldAt(b).localeCompare(heldAt(a)) || a.order - b.order || a.title.localeCompare(b.title, 'ja'),
      ),
    );
    return map;
  }, [documents, occurrenceById]);

  // 選択中のドキュメント（一覧アイテムをそのまま使う。roomId 等フル情報を持つ）。
  const selectedDoc = useMemo(
    () => documents.find((d) => d.id === selectedId) ?? null,
    [documents, selectedId],
  );

  // 選択が変わったらタイトルドラフトを同期。
  useEffect(() => {
    setTitleDraft(selectedDoc?.title ?? '');
  }, [selectedDoc?.id, selectedDoc?.title]);

  const handleAdded = useCallback(
    async (added: MeetingDocument[]) => {
      setCollapsed((c) => ({ ...c, [added[0].meetingId]: false }));
      await loadList(added[0].id);
      setReadingOnPhone(true);
      broadcastDocsChanged();
    },
    [loadList, broadcastDocsChanged],
  );

  const handleDropFiles = useCallback(
    async (meetingId: string, files: File[]) => {
      if (files.length === 0 || dropping) return;
      setDropping(meetingId);
      const { created, failed } = await uploadMeetingFiles(projectId, { meetingId }, files);
      if (created.length > 0) await handleAdded(created);
      setDropping(null);
      if (failed.length > 0) {
        showError(`${failed.map((f) => f.filename).join('、')} を入れられませんでした（${failed[0].reason}）`);
      }
    },
    [projectId, dropping, handleAdded, showError],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      if (!window.confirm('この資料を削除しますか？ファイルも消え、元に戻せません。')) return;
      try {
        await meetingDocumentApi.remove(id);
        if (selectedId === id) setSelectedId(null);
        await loadList();
        broadcastDocsChanged();
      } catch {
        showError('ドキュメントを削除できませんでした');
      }
    },
    [selectedId, loadList, broadcastDocsChanged, showError],
  );

  const toggleFolder = useCallback((key: string) => {
    setCollapsed((c) => ({ ...c, [key]: !c[key] }));
  }, []);

  // タイトルのインライン編集を確定（ローカル一覧も更新）。
  const commitTitle = useCallback(async () => {
    if (!selectedDoc) return;
    const next = titleDraft.trim();
    if (next === selectedDoc.title) return;
    try {
      await meetingDocumentApi.update(selectedDoc.id, { title: next });
      setDocuments((list) =>
        list.map((d) => (d.id === selectedDoc.id ? { ...d, title: next } : d)),
      );
      broadcastDocsChanged();
    } catch {
      // 保存できていない名前を、保存済みのように見せない
      setTitleDraft((draft) => (draft.trim() === next ? selectedDoc.title : draft));
      showError('ドキュメント名を保存できませんでした');
    }
  }, [selectedDoc, titleDraft, broadcastDocsChanged, showError]);

  // GOOGLE_DOC の URL 保存（自動保存）。ローカル一覧を即時更新（全件再取得しないので
  // 入力中に iframe が再読込されてチラつくのを防ぐ）。
  // URL を変えると取り込み済みの本文・タブ構成はサーバー側で消えるため、応答をそのまま反映する。
  const selectedDocId = selectedDoc?.id;
  const handleSaveGoogleUrl = useCallback(
    async (url: string) => {
      if (!selectedDocId) return;
      const updated = await meetingDocumentApi.update(selectedDocId, {
        googleDocUrl: url || null,
      });
      setDocuments((list) =>
        list.map((d) => (d.id === selectedDocId ? { ...d, ...updated } : d)),
      );
    },
    [selectedDocId],
  );

  const hasMeetings = sortedMeetings.length > 0;
  const selectedOccurrence = selectedDoc?.occurrenceId ? occurrenceById[selectedDoc.occurrenceId] : undefined;
  const heldOn = (d: MeetingDocument) => {
    const at = d.occurrenceId ? occurrenceById[d.occurrenceId]?.heldAt : null;
    return at ? new Date(at).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' }) : null;
  };

  return (
    <CanvasPage
      title="ミーティングドキュメント"
      backHref={`/dashboard/projects/${projectId}`}
      backLabel="プロジェクトへ戻る"
      actions={
        <>
          {canEdit && hasMeetings && (
            <Button size="sm" onClick={() => setAdding({})} className="h-8 bg-blue-600 px-2.5 text-xs hover:bg-blue-700">
              <Plus className="mr-1 h-4 w-4" />
              資料を追加
            </Button>
          )}
          <HeaderMenuAction label="会議を追加・編集" icon={CalendarClock} href={`/dashboard/projects/${projectId}/meetings`} />
          <HeaderMenuAction label="Google連携の設定" icon={HardDrive} href={`/dashboard/projects/${projectId}/integrations#google`} />
          <HowToPanel
            title="ミーティングドキュメントの使い方"
            steps={[
              '「資料を追加」で、PDF・PowerPoint・Excel などのファイル、GoogleのURL、メモを会議ごとに入れます。',
              '左の会議の名前にファイルを直接落としても、その会議の資料になります。',
              '開催回を選んでおくと、日付が付き、実会議の画面からも開けます。',
              'PDFと画像はこの画面で読めます。PowerPoint や Excel はダウンロードして開きます。',
              'GoogleのファイルはURLを貼るだけで表示します。「本文を取り込む」を押すと、検索の対象になります。',
              'メモは、何人かで同時に書けます。',
            ]}
          />
        </>
      }
    >
      <div className="flex h-full">
        {/* 左: 会議のフォルダと資料 */}
        <div
          className={cn(
            'w-full flex-shrink-0 flex-col overflow-y-auto border-r border-gray-200 p-2 lg:flex lg:w-80',
            readingOnPhone && selectedDoc ? 'hidden' : 'flex',
          )}
        >
          {loadingList && documents.length === 0 && !hasMeetings ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            </div>
          ) : listError ? (
            <p className="px-2 py-4 text-sm text-red-700">{listError}</p>
          ) : !hasMeetings ? (
            <div className="px-2 py-8 text-center text-sm text-gray-600">
              <p>資料は会議ごとに置きます。先に会議を作ってください。</p>
              <Link
                href={`/dashboard/projects/${projectId}/meetings`}
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"
              >
                <CalendarClock className="h-4 w-4" />
                会議を作る
              </Link>
            </div>
          ) : (
            sortedMeetings.map((meeting) => {
              const meetingDocs = docsByMeeting.get(meeting.id) ?? [];
              const isCollapsed = collapsed[meeting.id] ?? false;
              return (
                <div
                  key={meeting.id}
                  data-meeting={meeting.id}
                  onDragOver={(e) => {
                    if (!canEdit || !Array.from(e.dataTransfer.types).includes('Files')) return;
                    e.preventDefault();
                    setDragOver(meeting.id);
                  }}
                  onDragLeave={() => setDragOver((id) => (id === meeting.id ? null : id))}
                  onDrop={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    setDragOver(null);
                    void handleDropFiles(meeting.id, Array.from(e.dataTransfer.files));
                  }}
                  className={cn('rounded-md', dragOver === meeting.id && 'bg-blue-50 ring-2 ring-blue-400')}
                >
                  <div className="flex items-center gap-1 rounded-md px-1 py-1 hover:bg-gray-50">
                    <button
                      className="flex min-w-0 flex-1 items-center gap-1 text-left"
                      onClick={() => toggleFolder(meeting.id)}
                      aria-expanded={!isCollapsed}
                      title={meeting.name}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 flex-shrink-0 text-gray-400" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{meeting.name || '（無題）'}</span>
                      {dropping === meeting.id ? (
                        <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-blue-600" />
                      ) : (
                        <span className="flex-shrink-0 text-xs text-gray-500">{meetingDocs.length}</span>
                      )}
                    </button>
                    {canEdit && (
                      <button
                        className="flex-shrink-0 rounded p-1 text-gray-500 hover:bg-blue-50 hover:text-blue-700"
                        onClick={() => setAdding({ meetingId: meeting.id })}
                        aria-label={`「${meeting.name}」に資料を追加`}
                        title="この会議に資料を追加"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                  {!isCollapsed && meetingDocs.length > 0 && (
                    <ul className="mb-2 ml-3 space-y-0.5 border-l border-gray-200 pl-2">
                      {meetingDocs.map((d) => (
                        <DocRow
                          key={d.id}
                          doc={d}
                          heldOn={heldOn(d)}
                          selectedId={selectedId}
                          activeGtab={gtab}
                          canEdit={canEdit}
                          onSelectDoc={(id) => {
                            setSelectedId(id);
                            setReadingOnPhone(true);
                          }}
                          onSelectTab={handleSelectDocTab}
                          onDelete={handleDelete}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* 右: 選んだ資料 */}
        <div className={cn('min-w-0 flex-1 flex-col lg:flex', readingOnPhone && selectedDoc ? 'flex' : 'hidden')}>
          {!selectedDoc ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-gray-600">
              <FileText className="h-8 w-8 text-gray-400" aria-hidden="true" />
              <p>{documents.length > 0 ? '左から資料を選んでください。' : 'まだ資料がありません。'}</p>
              {canEdit && hasMeetings && documents.length === 0 && (
                <p>「資料を追加」か、左の会議にファイルを落とすと入ります。</p>
              )}
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 border-b border-gray-200 px-3 py-1.5">
                <button
                  type="button"
                  className="rounded p-1 text-gray-500 hover:bg-gray-100 lg:hidden"
                  onClick={() => setReadingOnPhone(false)}
                  aria-label="資料の一覧へ"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <KindBadge doc={selectedDoc} />
                <Input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  disabled={!canEdit}
                  aria-label="資料の名前"
                  placeholder="資料の名前"
                  className="h-8 max-w-xl border-transparent bg-transparent text-sm font-semibold focus-visible:border-input"
                />
                {selectedOccurrence && (
                  <span className="hidden shrink-0 text-xs text-gray-500 md:inline">{occurrenceLabel(selectedOccurrence)}</span>
                )}
              </div>

              {/* 本体（資料を切り替えたら作り直す） */}
              <div className="min-h-0 flex-1">
                {selectedDoc.kind === 'FILE' ? (
                  <MeetingFilePane key={selectedDoc.id} doc={selectedDoc} />
                ) : (
                  <MeetingDocPane
                    key={selectedDoc.id}
                    doc={selectedDoc}
                    canEdit={canEdit}
                    onSaveGoogleUrl={handleSaveGoogleUrl}
                    gtab={gtab}
                    onSelectTab={handleSelectTab}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {adding && (
        <AddMeetingDocumentsDialog
          projectId={projectId}
          meetings={sortedMeetings}
          occurrences={occurrences}
          initialMeetingId={adding.meetingId}
          onAdded={(added) => void handleAdded(added)}
          onClose={() => setAdding(null)}
        />
      )}
    </CanvasPage>
  );
}
