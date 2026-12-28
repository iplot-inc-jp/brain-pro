'use client';

/**
 * ミーティングドキュメント ページ。会議ごとに資料を置く。
 * FILE       = アップロードしたファイル（PDF・PowerPoint・Excel など）。
 * GOOGLE_DOC = Google の URL。
 * INTERNAL   = アプリの中で書くメモ（Liveblocks(Yjs)+Tiptap のリアルタイム共同編集）。
 * 左 = 会議体 → 開いた会議 → その回の資料。右 = 選んだ会議の議事録か、選んだ資料
 * （window 依存の MeetingDocPane は ssr:false で動的読込）。
 */

import { useState, useEffect, useCallback, useMemo, useRef, type ComponentProps, type DragEvent } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { usePageHistory } from '@/components/history/page-history';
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
import { AddMeetingDocumentsDialog } from '@/components/meetings/AddMeetingDocumentsDialog';
import { MeetingFilePane } from '@/components/meetings/MeetingFilePane';
import { MeetingRecordPane } from '@/components/meetings/MeetingRecordPane';
import {
  meetingDocumentApi,
  uploadMeetingFiles,
  type MeetingDocument,
  type MeetingDocumentKind,
  type GoogleTabs,
} from '@/lib/meeting-documents';
import { listMeetingOccurrences, type MeetingOccurrence } from '@/lib/meeting-occurrences';
import { SINGLE_MEETINGS, byNewest, heldOn, meetingTree, occurrenceLabel } from '@/lib/meeting-tree';
import { listMeetings, type Meeting } from '@/lib/stakeholders';
import { DeletedSection } from '@/components/known/deleted-filter';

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
  selectedId,
  activeGtab,
  canEdit,
  onSelectDoc,
  onSelectTab,
  onDelete,
}: {
  doc: MeetingDocument;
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

/** 右に開いているもの。開いた会議（その回の議事録）か、資料。 */
type Selection = { kind: 'occ' | 'doc'; id: string };
type AddDialog = ComponentProps<typeof AddMeetingDocumentsDialog>['initial'];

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

  const [selection, setSelection] = useState<Selection | null>(null);
  const selectedId = selection?.kind === 'doc' ? selection.id : null;

  // 資料を足す画面と、はじめに選んでおくもの
  const [adding, setAdding] = useState<AddDialog | null>(null);
  const [occurrences, setOccurrences] = useState<MeetingOccurrence[]>([]);
  // 直接落としたファイルを入れている会議体・会議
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
    async (selectAfter?: Selection) => {
      setLoadingList(true);
      setListError(null);
      try {
        const [mtgs, docs, occs] = await Promise.all([
          listMeetings(projectId),
          meetingDocumentApi.list(projectId),
          // 開いた会議が読めなくても、資料は見られる
          listMeetingOccurrences(projectId).catch(() => []),
        ]);
        setMeetings(mtgs);
        setOccurrences(occs);
        setDocuments(docs);
        setSelection((prev) => {
          const next = selectAfter ?? prev;
          if (next && (next.kind === 'doc' ? docs : occs).some((x) => x.id === next.id)) return next;
          if (docs[0]) return { kind: 'doc', id: docs[0].id };
          const newest = [...occs].sort(byNewest)[0];
          return newest ? { kind: 'occ', id: newest.id } : null;
        });
      } catch (e) {
        setListError(e instanceof Error ? e.message : '読込に失敗しました');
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
  usePageHistory({ refresh: () => loadList() });

  const searchParams = useSearchParams();
  const router = useRouter();
  const docParam = searchParams.get('doc');
  const occParam = searchParams.get('occ');

  // 選んだものを URL にも書く。サイドメニューの印が付き、URL を送れば同じ所が開く。
  const select = useCallback(
    (next: Selection) => {
      setSelection(next);
      setReadingOnPhone(true);
      router.replace(`/dashboard/projects/${projectId}/meeting-documents?${next.kind}=${next.id}`, { scroll: false });
    },
    [router, projectId],
  );

  // サイドメニューなどからの遷移（?doc=<id> / ?occ=<id>）。同じ URL は1度だけ反映する
  // （一覧を読み直すたびに反映すると、足したばかりの資料から引き戻してしまう）。
  const appliedParam = useRef<string | null>(null);
  useEffect(() => {
    const target: Selection | null = docParam ? { kind: 'doc', id: docParam } : occParam ? { kind: 'occ', id: occParam } : null;
    const key = target && `${target.kind}=${target.id}`;
    if (!target || key === appliedParam.current) return;
    if (!(target.kind === 'doc' ? documents : occurrences).some((x) => x.id === target.id)) return;
    appliedParam.current = key;
    setSelection(target);
    setReadingOnPhone(true);
  }, [docParam, occParam, documents, occurrences]);

  // Google タブ（?gtab=<tabId|gid>）。URL の doc と選択中ドキュメントが一致するときだけ有効
  // （URL が追いつくまでのあいだ、ほかの資料の gtab を当てない）。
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
      setSelection({ kind: 'doc', id: docId });
      router.replace(
        `/dashboard/projects/${projectId}/meeting-documents?doc=${docId}&gtab=${encodeURIComponent(tabId)}`,
        { scroll: false },
      );
    },
    [router, projectId],
  );

  const tree = useMemo(() => meetingTree(meetings, occurrences, documents), [meetings, occurrences, documents]);
  const sortedMeetings = useMemo(() => tree.flatMap((b) => b.meeting ?? []), [tree]);
  const occurrenceById = useMemo(
    () => Object.fromEntries(occurrences.map((o) => [o.id, o])) as Record<string, MeetingOccurrence | undefined>,
    [occurrences],
  );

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
      const first: Selection = { kind: 'doc', id: added[0].id };
      await loadList(first);
      select(first);
      broadcastDocsChanged();
    },
    [loadList, select, broadcastDocsChanged],
  );

  const handleDropFiles = useCallback(
    async (files: File[], meetingId: string, occurrenceId?: string) => {
      if (files.length === 0 || dropping) return;
      setDropping(occurrenceId ?? meetingId);
      const target = { meetingId, ...(occurrenceId ? { occurrenceId } : {}) };
      const { created, failed } = await uploadMeetingFiles(projectId, target, files);
      if (created.length > 0) await handleAdded(created);
      setDropping(null);
      if (failed.length > 0) {
        showError(`${failed.map((f) => f.filename).join('、')} を追加できませんでした（${failed[0].reason}）`);
      }
    },
    [projectId, dropping, handleAdded, showError],
  );

  const handleDelete = useCallback(
    async (id: string) => {
      if (!window.confirm('この資料を削除しますか？「削除済みを除く」を外すと、復元できます。')) return;
      try {
        const meetingOf = documents.find((d) => d.id === id)?.occurrenceId;
        await meetingDocumentApi.remove(id);
        // 開いていた資料を消したら、その資料のあった会議へ戻る
        await loadList(selectedId === id && meetingOf ? { kind: 'occ', id: meetingOf } : undefined);
        broadcastDocsChanged();
      } catch {
        showError('ドキュメントを削除できませんでした');
      }
    },
    [selectedId, documents, loadList, broadcastDocsChanged, showError],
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
  const record = selection?.kind === 'occ' ? occurrenceById[selection.id] : undefined;
  const reading = !!selectedDoc || !!record;

  /** ファイルを直接落とせる場所。会議の行に落とすとその回の、会議体の名前に落とすと回を決めない資料になる。 */
  const dropTarget = (meetingId: string | null, occurrenceId?: string) => {
    const key = occurrenceId ?? meetingId;
    if (!canEdit || !meetingId) return {};
    return {
      onDragOver: (e: DragEvent) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        setDragOver(key);
      },
      onDragLeave: () => setDragOver((id) => (id === key ? null : id)),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOver(null);
        void handleDropFiles(Array.from(e.dataTransfer.files), meetingId, occurrenceId);
      },
    };
  };
  const dropClass = (key: string) => cn('rounded-md', dragOver === key && 'bg-blue-50 ring-2 ring-blue-400');

  const docRow = (d: MeetingDocument) => (
    <DocRow
      key={d.id}
      doc={d}
      selectedId={selectedId}
      activeGtab={gtab}
      canEdit={canEdit}
      onSelectDoc={(id) => select({ kind: 'doc', id })}
      onSelectTab={handleSelectDocTab}
      onDelete={handleDelete}
    />
  );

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
              '左に、開催した会議が会議体ごとに新しい順で並びます。押すと、その回の議事録と決定事項を閲覧できます。',
              '「全文」で、発言の全文（文字起こし）を閲覧・検索できます。未登録のときは、貼り付けかファイルの選択で登録します。',
              '「資料を追加」で、PDF・PowerPoint・Excel などのファイル、Googleのファイル、メモを会議ごとに追加します。',
              '左の会議へファイルを直接ドロップしても、その回の資料になります。',
              '「Googleドキュメントを作成」で、議事録入りのドキュメントを自分のGoogleドライブに作成し、その回の資料に追加します。',
              'PDF・画像・PowerPoint・Word・Excel は、この画面で閲覧できます。',
              'GoogleのファイルはURLを貼り付けると表示されます。「本文を取込」を押すと、検索の対象になります。',
              'メモは、複数人で同時に編集できます。',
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
            readingOnPhone && reading ? 'hidden' : 'flex',
          )}
        >
          {loadingList && tree.length === 0 ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            </div>
          ) : listError ? (
            <p className="px-2 py-4 text-sm text-red-700">{listError}</p>
          ) : tree.length === 0 ? (
            <div className="px-2 py-8 text-center text-sm text-gray-600">
              <p>資料は会議ごとに管理します。先に会議を作成してください。</p>
              <Link
                href={`/dashboard/projects/${projectId}/meetings`}
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline"
              >
                <CalendarClock className="h-4 w-4" />
                会議を作成
              </Link>
            </div>
          ) : (
            tree.map(({ meeting, held, loose }) => {
              const key = meeting?.id ?? 'single';
              const name = meeting ? meeting.name || '（無題）' : SINGLE_MEETINGS;
              const isCollapsed = collapsed[key] ?? false;
              return (
                <div key={key} data-meeting={key} {...dropTarget(meeting?.id ?? null)} className={dropClass(key)}>
                  <div className="flex items-center gap-1 rounded-md px-1 py-1 hover:bg-gray-50">
                    <button
                      className="flex min-w-0 flex-1 items-center gap-1 text-left"
                      onClick={() => toggleFolder(key)}
                      aria-expanded={!isCollapsed}
                      title={name}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4 flex-shrink-0 text-gray-500" />
                      ) : (
                        <ChevronDown className="h-4 w-4 flex-shrink-0 text-gray-500" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-gray-900">{name}</span>
                      {dropping === key ? (
                        <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-blue-600" />
                      ) : (
                        <span className="flex-shrink-0 text-xs tabular-nums text-gray-600">{held.length}回</span>
                      )}
                    </button>
                    {canEdit && meeting && (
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
                  {!isCollapsed && (
                    <div className="mb-2 ml-3 space-y-0.5 border-l border-gray-200 pl-2">
                      {held.length === 0 && loose.length === 0 && (
                        <p className="px-2 py-1 text-xs text-gray-600">未開催</p>
                      )}
                      {held.map(({ occurrence: o, docs }) => {
                        const active = record?.id === o.id;
                        return (
                          <div
                            key={o.id}
                            data-occurrence={o.id}
                            {...dropTarget(meeting?.id ?? null, o.id)}
                            className={dropClass(o.id)}
                          >
                            <button
                              className={cn(
                                'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm',
                                active ? 'bg-blue-50 text-blue-700' : 'text-gray-800 hover:bg-gray-50',
                              )}
                              onClick={() => select({ kind: 'occ', id: o.id })}
                              aria-current={active || undefined}
                              title={occurrenceLabel(o)}
                            >
                              <span className="w-11 flex-shrink-0 text-xs tabular-nums text-gray-600">{heldOn(o.heldAt)}</span>
                              <span className="min-w-0 flex-1 truncate">{o.title || '（無題）'}</span>
                              {dropping === o.id && <Loader2 className="h-3.5 w-3.5 flex-shrink-0 animate-spin text-blue-600" />}
                            </button>
                            {docs.length > 0 && <ul className="ml-6 space-y-0.5">{docs.map(docRow)}</ul>}
                          </div>
                        );
                      })}
                      {loose.length > 0 && <ul className="space-y-0.5">{loose.map(docRow)}</ul>}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div className="mt-auto space-y-2 pt-3">
            <DeletedSection projectId={projectId} models={['meetingDocument']} reload={() => loadList()} />
          </div>
        </div>

        {/* 右: 選んだ会議の記録か、選んだ資料 */}
        <div className={cn('min-w-0 flex-1 flex-col lg:flex', readingOnPhone && reading ? 'flex' : 'hidden')}>
          {record ? (
            <>
              <button
                type="button"
                className="flex shrink-0 items-center gap-1 border-b border-gray-200 px-3 py-2 text-sm text-gray-700 lg:hidden"
                onClick={() => setReadingOnPhone(false)}
              >
                <ChevronLeft className="h-4 w-4" />
                会議一覧へ
              </button>
              <div className="min-h-0 flex-1">
                <MeetingRecordPane
                  key={record.id}
                  projectId={projectId}
                  occurrence={record}
                  documents={documents.filter((d) => d.occurrenceId === record.id)}
                  canEdit={canEdit}
                  uploading={dropping === record.id}
                  onOpenDocument={(id) => select({ kind: 'doc', id })}
                  onFiles={(files) => void handleDropFiles(files, record.meetingId!, record.id)}
                  onCreateGoogleDoc={() =>
                    setAdding({ meetingId: record.meetingId!, occurrenceId: record.id, source: 'GOOGLE_NEW' })
                  }
                  onTranscriptSaved={(hasTranscript) =>
                    setOccurrences((prev) => prev.map((o) => (o.id === record.id ? { ...o, hasTranscript } : o)))
                  }
                />
              </div>
            </>
          ) : !selectedDoc ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-gray-600">
              <FileText className="h-8 w-8 text-gray-400" aria-hidden="true" />
              <p>{documents.length > 0 ? '左から会議か資料を選択してください。' : 'まだ資料がありません。'}</p>
              {canEdit && hasMeetings && documents.length === 0 && (
                <p>「資料を追加」か、左の会議へのファイルのドロップで追加できます。</p>
              )}
              {canEdit && !hasMeetings && (
                <p>
                  会議は「実会議」で追加するか、
                  <Link href={`/dashboard/projects/${projectId}/integrations#crm`} className="text-blue-700 underline">CRMの顧客・案件を追加</Link>
                  と議事録と一緒に届きます。
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-2 border-b border-gray-200 px-3 py-1.5">
                <button
                  type="button"
                  className="rounded p-1 text-gray-500 hover:bg-gray-100 lg:hidden"
                  onClick={() => setReadingOnPhone(false)}
                  aria-label="資料一覧へ"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <KindBadge doc={selectedDoc} />
                <Input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={commitTitle}
                  disabled={!canEdit}
                  aria-label="資料名"
                  placeholder="資料名"
                  className="h-8 max-w-xl border-transparent bg-transparent text-sm font-semibold focus-visible:border-input"
                />
                {selectedOccurrence && (
                  <button
                    type="button"
                    onClick={() => select({ kind: 'occ', id: selectedOccurrence.id })}
                    className="hidden shrink-0 text-xs text-blue-700 hover:underline md:inline"
                  >
                    {occurrenceLabel(selectedOccurrence)}
                  </button>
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
          initial={adding}
          onAdded={(added) => void handleAdded(added)}
          onClose={() => setAdding(null)}
        />
      )}
    </CanvasPage>
  );
}
