'use client';

/**
 * ER図ページ。
 *
 * データカタログのテーブル（カラム含む）をERエンティティカードとして描き、
 * データオブジェクト（DFDデータストア／オブジェクト関係性マップと共通のマスタ）を
 * **点線の角丸囲み**としてグルーピング表示する。
 *
 * - GET /er-graph で objects / tables(columns) / fkEdges / relations を取得し SVG キャンバスに描画
 * - テーブルのドラッグ → erPosition をデバウンス一括保存（PUT /er-positions）
 * - 表示モード切替（全カラム / キーのみ / テーブル名のみ）・自動整列・ズーム/パン
 * - 「テーブル一覧」タブで「所属オブジェクト」を即時変更（PUT /tables/:id/data-object）
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { usePageHistory } from '@/components/history/page-history';
import { onBeforeRestore } from '@/lib/operation-history';
import { Boxes, Database, Loader2, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CanvasPage, SEGMENTED, segmentClass } from '@/components/ui/canvas-page';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { dataObjectApi, type ErGraphDto, type PositionItem } from '@/lib/data-objects';
import { DEFAULT_OBJECT_COLOR, OBJECT_COLORS } from '../object-map/_components/object-map-shared';
import { ErCanvas } from './_components/ErCanvas';
import { TableListPanel } from './_components/TableListPanel';
import { CreateObjectDialog } from './_components/CreateObjectDialog';
import {
  computeAutoArrange,
  placeUnpositioned,
  type ErDisplayMode,
  type Point,
} from './_components/er-layout';
import { useReadOnly } from '@/components/read-only-context';
import { EditGate } from '@/components/edit-gate';

/** ドラッグ後の位置保存デバウンス（ms） */
const SAVE_DEBOUNCE_MS = 800;

const TABS = [
  { key: 'diagram', label: '図' },
  { key: 'tables', label: 'テーブル一覧' },
] as const;

export default function ErDiagramPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit, loading: accessLoading } = useReadOnly();

  const [graph, setGraph] = useState<ErGraphDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 操作系（保存・紐づけ）の軽微なエラー。キャンバスは生かしたままバナー表示する */
  const [actionError, setActionError] = useState<string | null>(null);

  const [view, setView] = useState<(typeof TABS)[number]['key']>('diagram');
  const [mode, setMode] = useState<ErDisplayMode>('all');

  // テーブル位置（ローカルが正。ドラッグで更新し、デバウンスでサーバへ一括保存）
  const [positions, setPositions] = useState<Record<string, Point>>({});
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const dirtyIdsRef = useRef<Set<string>>(new Set());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savingPositions, setSavingPositions] = useState(false);

  /** 読み込み時に自動で置いた、まだサーバに無い位置（編集権限があれば1回だけ保存する） */
  const [autoPlaced, setAutoPlaced] = useState<PositionItem[]>([]);

  const [arranging, setArranging] = useState(false);
  const [savingLinkTableId, setSavingLinkTableId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  // オブジェクト作成ダイアログ。一覧の select「＋新規作成」起点のときは
  // pendingLinkTableId に紐づけ先テーブルIDを保持し、作成後にそのテーブルへ紐づける。
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [pendingLinkTableId, setPendingLinkTableId] = useState<string | null>(null);

  // ===== 取得 =====

  const load = useCallback(async ({ savePlaced = true } = {}) => {
    setLoading(true);
    setError(null);
    try {
      const g = await dataObjectApi.getErGraph(projectId);
      setGraph(g);

      // 位置の初期化。まだ位置の無いテーブル（原点のまま）は、配置済みの範囲の外へ置く。
      const init: Record<string, Point> = {};
      for (const t of g.tables) init[t.id] = { x: t.erPositionX, y: t.erPositionY };
      const placed = placeUnpositioned(g.objects, g.tables);
      placed.forEach((p, id) => {
        init[id] = p;
      });
      // 未保存（dirty）のドラッグ位置はローカル値を優先し、サーバ値で巻き戻さない。
      // dirty のままにしておけば、保留中のデバウンス保存／次回の flush で保存される。
      for (const id of Array.from(dirtyIdsRef.current)) {
        if (!(id in init)) {
          // テーブル自体が消えていたら保存対象がないので破棄
          dirtyIdsRef.current.delete(id);
          continue;
        }
        const p = positionsRef.current[id];
        if (p) init[id] = p;
      }
      setPositions(init);
      if (!savePlaced) return;
      setAutoPlaced(
        Array.from(placed.keys())
          .filter((id) => !dirtyIdsRef.current.has(id))
          .map((id) => ({ id, positionX: init[id].x, positionY: init[id].y })),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ER図の取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);
  // 戻したあとに自動で置いた位置は、保存しない（保存すると新しい操作になり、続けて戻せない）
  usePageHistory({ refresh: () => load({ savePlaced: false }) });

  // 自動で置いた位置を保存する。保存しないと、開くたびに・人によって並びが変わってしまう。
  useEffect(() => {
    if (accessLoading || !canEdit || autoPlaced.length === 0) return;
    // 保存を待つ間に動かされたテーブルは、ドラッグ側の保存に任せる
    const items = autoPlaced.filter((p) => !dirtyIdsRef.current.has(p.id));
    setAutoPlaced([]);
    if (items.length === 0) return;
    dataObjectApi.saveErPositions(projectId, items).catch((err) => {
      setActionError(err instanceof Error ? err.message : 'ER図位置の保存に失敗しました');
    });
  }, [accessLoading, canEdit, autoPlaced, projectId]);

  // ===== 位置保存（デバウンス一括） =====

  const flushSavePositions = useCallback(async () => {
    const ids = Array.from(dirtyIdsRef.current);
    if (ids.length === 0) return;
    const items = ids
      .map((id) => {
        const p = positionsRef.current[id];
        return p ? { id, positionX: p.x, positionY: p.y } : null;
      })
      .filter((v): v is { id: string; positionX: number; positionY: number } => v !== null);
    if (items.length === 0) return;
    const sent = positionsRef.current;
    setSavingPositions(true);
    try {
      await dataObjectApi.saveErPositions(projectId, items);
      // 送信中にさらに動かされたものは、未保存のまま残す
      ids.forEach((id) => {
        if (positionsRef.current[id] === sent[id]) dirtyIdsRef.current.delete(id);
      });
      setActionError(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ER図位置の保存に失敗しました');
    } finally {
      setSavingPositions(false);
    }
  }, [projectId]);

  const scheduleSavePositions = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void flushSavePositions();
    }, SAVE_DEBOUNCE_MS);
  }, [flushSavePositions]);

  // 画面を離れるときと操作を戻す前は、保存待ちの位置をその場で送る
  useEffect(() => {
    const flush = () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      void flushSavePositions();
    };
    const off = onBeforeRestore(flush);
    return () => {
      off();
      flush();
    };
  }, [flushSavePositions]);

  const handleMoveTable = useCallback((tableId: string, position: Point) => {
    dirtyIdsRef.current.add(tableId);
    setPositions((prev) => ({ ...prev, [tableId]: position }));
  }, []);

  const handleDragEnd = useCallback(() => {
    scheduleSavePositions();
  }, [scheduleSavePositions]);

  // ===== 自動整列 =====

  const handleAutoArrange = useCallback(async () => {
    if (!graph) return;
    setArranging(true);
    try {
      const arranged = computeAutoArrange(graph.objects, graph.tables);
      const next: Record<string, Point> = { ...positionsRef.current };
      const items: { id: string; positionX: number; positionY: number }[] = [];
      arranged.forEach((p, id) => {
        next[id] = p;
        items.push({ id, positionX: p.x, positionY: p.y });
      });
      setPositions(next);
      if (items.length > 0) {
        await dataObjectApi.saveErPositions(projectId, items);
      }
      setActionError(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ER図位置の保存に失敗しました');
    } finally {
      setArranging(false);
    }
  }, [graph, projectId]);

  // ===== テーブル ⇄ オブジェクト紐づけ（一覧パネルから即時保存） =====

  const handleLinkChange = useCallback(
    async (tableId: string, dataObjectId: string | null) => {
      if (!graph) return;
      const prevValue = graph.tables.find((t) => t.id === tableId)?.dataObjectId ?? null;
      if (prevValue === dataObjectId) return;
      // 楽観更新（点線囲み・一覧グルーピングへ即反映）
      setGraph((g) =>
        g
          ? { ...g, tables: g.tables.map((t) => (t.id === tableId ? { ...t, dataObjectId } : t)) }
          : g,
      );
      setSavingLinkTableId(tableId);
      try {
        await dataObjectApi.linkTableToObject(tableId, dataObjectId);
        setActionError(null);
      } catch (err) {
        // 失敗したら巻き戻す
        setGraph((g) =>
          g
            ? {
                ...g,
                tables: g.tables.map((t) =>
                  t.id === tableId ? { ...t, dataObjectId: prevValue } : t,
                ),
              }
            : g,
        );
        setActionError(err instanceof Error ? err.message : 'テーブルの紐づけに失敗しました');
      } finally {
        setSavingLinkTableId(null);
      }
    },
    [graph],
  );

  // ===== オブジェクト新規作成（ダイアログ → 共通マスタとして作成） =====

  /** ダイアログを開く。fromTableId 指定時は作成後にそのテーブルへ紐づける */
  const openCreateDialog = useCallback((fromTableId: string | null = null) => {
    setPendingLinkTableId(fromTableId);
    setCreateDialogOpen(true);
  }, []);

  const handleCreateDialogOpenChange = useCallback((open: boolean) => {
    setCreateDialogOpen(open);
    // 閉じたら（キャンセル含む）紐づけ予約はクリア
    if (!open) setPendingLinkTableId(null);
  }, []);

  const handleCreateObject = useCallback(
    async (name: string, description: string) => {
      // 色は object-map ページの handleAddObject と同じ既定値。
      // 関係性マップでの位置と並び順は、既存と重ならないようサーバが決める。
      const count = graph?.objects.length ?? 0;
      // 作成失敗はそのまま throw し、ダイアログ側で表示する（開いたまま・入力保持）
      const created = await dataObjectApi.createObject(projectId, {
        name,
        description: description || undefined,
        color: OBJECT_COLORS[count % OBJECT_COLORS.length] ?? DEFAULT_OBJECT_COLOR,
      });
      // select の「＋新規作成」起点なら、作成と同時にそのテーブルを紐づける。
      // 紐づけだけ失敗してもオブジェクトは作成済みなので、バナー表示に留めて
      // load() は必ず実行する（作成結果を ER 図・一覧へ反映し、再試行での重複作成を防ぐ）。
      try {
        if (pendingLinkTableId) {
          await dataObjectApi.linkTableToObject(pendingLinkTableId, created.id);
        }
        setActionError(null);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'テーブルの紐づけに失敗しました');
      }
      await load();
    },
    [graph, projectId, pendingLinkTableId, load],
  );

  // ===== DFDから取り込み（オブジェクト0件のときの導線） =====

  const handleImportFromDfd = useCallback(async () => {
    setImporting(true);
    try {
      await dataObjectApi.importFromDfd(projectId);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'DFDからの取り込みに失敗しました');
    } finally {
      setImporting(false);
    }
  }, [projectId, load]);

  const hasTables = (graph?.tables.length ?? 0) > 0;
  const hasObjects = (graph?.objects.length ?? 0) > 0;

  const fkEdgeCount = graph?.fkEdges.length ?? 0;
  const summary = useMemo(() => {
    if (!graph) return '';
    return `オブジェクト ${graph.objects.length} / テーブル ${graph.tables.length} / FK ${fkEdgeCount} / 関係 ${graph.relations.length}`;
  }, [graph, fkEdgeCount]);

  return (
    <CanvasPage
      title="ER図"
      help="データカタログのテーブルを並べ、オブジェクト（点線の囲み）ごとにまとめた図です。オブジェクトは、DFDのデータストア・オブジェクト関係性マップと同じものを指します。"
      backHref={`/dashboard/projects/${projectId}`}
      backLabel="プロジェクトへ戻る"
      tabs={
        <div role="group" aria-label="表示の切り替え" className={SEGMENTED}>
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              aria-pressed={view === tab.key}
              onClick={() => setView(tab.key)}
              className={segmentClass(view === tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      }
      actions={
        <>
          {canEdit && (
            <Button size="sm" onClick={() => openCreateDialog()} className="h-8 bg-blue-600 px-2.5 text-xs hover:bg-blue-700">
              <Plus className="mr-1 h-4 w-4" />
              オブジェクト追加
            </Button>
          )}
          <HowToPanel
            title="ER図の使い方"
            steps={[
              'テーブルのカードをドラッグして並べます（位置は自動で保存）。点線の囲みはカードに合わせて動きます。',
              '2本指のスクロールか背景のドラッグで動かし、右下のバーか、⌘（Ctrl）を押しながらのスクロールで拡大・縮小します。',
              '「全カラム / キーのみ / テーブル名のみ」で、カードに出す内容を切り替えます。',
              'テーブル間の実線はFK参照、囲み同士の点線はオブジェクトの関係です。両端の 1 / N は、対応する件数を表します。',
              '「…」の「自動整列」で、オブジェクトごとに並べ直せます（未分類は最後）。',
              '「テーブル一覧」のタブで、テーブルの所属オブジェクトを変えられます。テーブル名を押すと、データカタログの詳細が開きます。',
              '「オブジェクト追加」で新しい囲みを作ります。テーブル一覧の所属の欄からも作れ、そのテーブルがそのまま入ります。',
              'カラムやFKは、データカタログのテーブルの詳細で直します。',
            ]}
          />
          <ManualButton feature="er-diagram" />
        </>
      }
      notice={
        <>
          {actionError && (
            <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
              <span className="min-w-0 flex-1">{actionError}</span>
              <button type="button" aria-label="お知らせを閉じる" title="閉じる" onClick={() => setActionError(null)} className="shrink-0 rounded p-0.5 hover:bg-red-100">
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
          {graph && hasTables && !hasObjects && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
              <Boxes className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">オブジェクトがまだ無いため、すべてのテーブルを「未分類」に並べています。</span>
              <Link href={`/dashboard/projects/${projectId}/object-map`} className="shrink-0 underline">
                関係性マップを開く
              </Link>
              {canEdit && (
                <Button
                  size="sm"
                  onClick={handleImportFromDfd}
                  disabled={importing}
                  className="h-7 bg-amber-600 px-2 text-xs text-white hover:bg-amber-700"
                >
                  {importing && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  DFDから取り込む
                </Button>
              )}
            </div>
          )}
        </>
      }
    >
      {loading && !graph ? (
        // 読み直しのあいだは図を残し、拡大率を保つ
        <div className="flex h-full items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        </div>
      ) : error ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-red-600">{error}</p>
          <Button variant="outline" onClick={() => void load()}>
            再読み込み
          </Button>
        </div>
      ) : !graph || !hasTables ? (
        <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
          <Database className="h-10 w-10 text-gray-300" />
          <p className="text-gray-600">
            テーブルがまだありません。
            <br />
            データカタログにテーブルを登録すると、ここに図が出ます。
          </p>
          <Button asChild className="bg-blue-600 hover:bg-blue-700">
            <Link href={`/dashboard/projects/${projectId}/catalog`}>
              <Database className="mr-2 h-4 w-4" />
              データカタログを開く
            </Link>
          </Button>
        </div>
      ) : view === 'diagram' ? (
        <ErCanvas
          graph={graph}
          positions={positions}
          mode={mode}
          onModeChange={setMode}
          onMoveTable={canEdit ? handleMoveTable : () => {}}
          onDragEnd={canEdit ? handleDragEnd : () => {}}
          onAutoArrange={canEdit ? () => void handleAutoArrange() : undefined}
          arranging={arranging}
          savingPositions={savingPositions}
        />
      ) : (
        <div className="h-full space-y-3 overflow-y-auto p-4">
          <p className="text-xs text-gray-600">{summary}</p>
          <EditGate dim={false}>
            <TableListPanel
              projectId={projectId}
              objects={graph.objects}
              tables={graph.tables}
              savingLinkTableId={savingLinkTableId}
              onLinkChange={(tableId, dataObjectId) => void handleLinkChange(tableId, dataObjectId)}
              onCreateForTable={(tableId) => openCreateDialog(tableId)}
            />
          </EditGate>
        </div>
      )}

      {/* オブジェクト作成ダイアログ（共通マスタとして作成。select 起点なら作成後に紐づけ） */}
      <CreateObjectDialog
        open={createDialogOpen}
        onOpenChange={handleCreateDialogOpenChange}
        onSubmit={handleCreateObject}
      />
    </CanvasPage>
  );
}
