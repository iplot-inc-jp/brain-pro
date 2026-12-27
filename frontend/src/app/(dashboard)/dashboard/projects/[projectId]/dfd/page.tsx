'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { usePageHistory } from '@/components/history/page-history';
import { Boxes, GitBranch, Loader2, Network, Pencil, Plus, RotateCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CanvasPage, SEGMENTED, segmentClass } from '@/components/ui/canvas-page';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { ShareLinkDialog } from '@/components/share/ShareLinkDialog';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { useToast } from '@/components/ui/use-toast';
import { DfdCanvas } from '@/components/dfd/DfdCanvas';
import { DfdDeleteDialog, DfdNameDialog, DfdPicker } from '@/components/dfd/DfdPicker';
import { tellDfdList } from '@/components/dfd/dfd-tree';
import { DataFlowTable } from '@/components/dfd/DataFlowTable';
import { InformationTypeRegistry } from '@/components/dfd/InformationTypeRegistry';
import {
  dfdApi,
  dfdName,
  type DfdDiagram,
  type DfdSummary,
  type DfdNode as DfdNodeModel,
  type DfdFlow as DfdFlowModel,
  type DfdNodeKind,
  type DfdAnnotation,
  type DfdAnnotationKind,
  type InformationType,
} from '@/lib/dfd';
import { dataObjectApi, type DataObjectDto } from '@/lib/data-objects';
import { useReadOnly } from '@/components/read-only-context';
import { EditGate } from '@/components/edit-gate';
import { ExportImportButton } from '@/components/io/ExportImportButton';
import { entityJsonIo, type EntityBundle } from '@/lib/io';

/**
 * DFD。1プロジェクトに何枚でも持てる。
 * - 指定なし: プロジェクト全体。処理 = 業務フロー、矢印 = フロー間の連携。処理を開くと、その業務フローの図へ移る。
 * - ?flow=: その業務フローの図。処理 = 業務フローの工程。
 * - ?diagram=: 追加した図。業務フローとは結び付かず、手で描く。
 */
export default function ProjectDfdPage() {
  const projectId = useParams().projectId as string;
  const query = useSearchParams();
  const flowId = query.get('flow');
  const extraId = flowId ? null : query.get('diagram');
  // 図が変わったら状態（図・付箋・表示位置）を作り直す
  return <DfdView key={flowId ?? extraId ?? 'project'} projectId={projectId} flowId={flowId} extraId={extraId} />;
}

const TABS = [
  { key: 'diagram', label: '図' },
  { key: 'table', label: '一覧表' },
  { key: 'types', label: '帳票（input/output）' },
] as const;

function DfdView({ projectId, flowId, extraId }: { projectId: string; flowId: string | null; extraId: string | null }) {
  const router = useRouter();
  const base = `/dashboard/projects/${projectId}/dfd`;
  const { toast } = useToast();
  const { canEdit } = useReadOnly();
  // 閲覧専用時に編集系コールバックを無効化（DfdCanvas は全て ?. 呼び）。
  const ro = <T,>(fn: T): T | undefined => (canEdit ? fn : undefined);

  const [diagram, setDiagram] = useState<DfdDiagram | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<(typeof TABS)[number]['key']>('diagram')
  const [diagrams, setDiagrams] = useState<DfdSummary[]>([]);
  const [dialog, setDialog] = useState<'create' | 'rename' | 'delete' | null>(null);
  const [informationTypes, setInformationTypes] = useState<InformationType[]>([]);
  // オブジェクト（共通マスタ）一覧。DATA_STORE ノードの紐づけセレクタ・バッジに使う。
  const [dataObjects, setDataObjects] = useState<DataObjectDto[]>([]);
  // 注釈（付箋・メモ）。diagram.nodes/flows とは別系統（再生成の影響を受けない）。
  const [annotations, setAnnotations] = useState<DfdAnnotation[]>([]);
  // 未統合データストア → オブジェクト統合（import-from-dfd）の実行中フラグ。
  const [integrating, setIntegrating] = useState(false);

  const fetchDiagram = useCallback(
    () =>
      flowId ? dfdApi.getByFlow(flowId) : extraId ? dfdApi.getById(extraId) : dfdApi.getByProject(projectId),
    [flowId, extraId, projectId],
  );

  // 図の一覧。取れなくても、いまの図は表示できる
  const loadDiagrams = useCallback(async () => {
    try {
      const list = await dfdApi.list(projectId);
      setDiagrams(list);
      tellDfdList(projectId, list);
    } catch (err) {
      console.error('Failed to fetch DFD list:', err);
    }
  }, [projectId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDiagram(await fetchDiagram());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }, [fetchDiagram]);

  // オブジェクト（共通マスタ）を取得（失敗してもDFD表示は継続）
  const loadDataObjects = useCallback(async () => {
    try {
      const graph = await dataObjectApi.getGraph(projectId);
      setDataObjects(graph.objects);
    } catch (err) {
      console.error('Failed to fetch data objects:', err);
    }
  }, [projectId]);

  useEffect(() => {
    // 全体の図は、開いたときに無ければ作られる。一覧はそのあとに読む
    void load().then(loadDiagrams);
    void loadDataObjects();
  }, [load, loadDiagrams, loadDataObjects]);

  // 注釈（付箋・メモ）一覧を取得（GET /dfd-diagrams/:diagramId/annotations）。
  // 取得失敗はDFD描画の致命ではない（付箋が出ないだけ）。
  const fetchAnnotations = useCallback(async (diagramId: string) => {
    try {
      const list = await dfdApi.listAnnotations(diagramId);
      setAnnotations(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error('Failed to fetch annotations:', err);
    }
  }, []);

  // 保存に失敗したとき、画面を閉じずにサーバの状態へ戻す（失敗の通知は DfdCanvas が行う）
  const resync = useCallback(async () => {
    try {
      setDiagram(await fetchDiagram());
    } catch {
      /* 再取得も失敗したら現状維持 */
    }
  }, [fetchDiagram]);

  const diagramId = diagram?.id ?? null;
  useEffect(() => {
    if (diagramId) void fetchAnnotations(diagramId);
  }, [diagramId, fetchAnnotations]);

  // 戻したあとは、拡大率を保ったまま読み直す。見ていた図を足した操作を戻したときは、全体の図へ移る。
  usePageHistory({
    on: diagramId ? `DFD:${diagramId},DFD_LIST` : null,
    refresh: async () => {
      try {
        const next = await fetchDiagram();
        setDiagram(next);
        await Promise.all([fetchAnnotations(next.id), loadDiagrams(), loadDataObjects()]);
      } catch {
        await loadDiagrams();
        router.replace(base);
      }
    },
  });

  // ===========================================
  // 注釈（付箋・メモ）の追加・更新・削除
  // 成功後は annotations 状態を楽観更新（位置/本文の小刻みな更新で再取得を避けちらつきを防ぐ）。
  // ===========================================
  const handleAddAnnotation = useCallback(
    async (kind: DfdAnnotationKind, init: { positionX: number; positionY: number }) => {
      if (!diagramId) return;
      const created = await dfdApi.addAnnotation(diagramId, {
        kind,
        text: '',
        positionX: init.positionX,
        positionY: init.positionY,
      });
      setAnnotations((prev) => [...prev, created]);
    },
    [diagramId],
  );

  const handleUpdateAnnotation = useCallback(
    async (id: string, patch: Partial<Omit<DfdAnnotation, 'id'>>) => {
      if (!diagramId) return;
      // 楽観更新（ドラッグ移動・本文編集が即座に反映され、再取得のちらつきを避ける）
      setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
      try {
        await dfdApi.updateAnnotation(id, patch);
      } catch (err) {
        // 失敗時はサーバ状態へ戻す
        void fetchAnnotations(diagramId);
        throw err;
      }
    },
    [diagramId, fetchAnnotations],
  );

  const handleDeleteAnnotation = useCallback(
    async (id: string) => {
      if (!diagramId) return;
      // 楽観更新（削除を即座に反映）
      setAnnotations((prev) => prev.filter((a) => a.id !== id));
      try {
        await dfdApi.deleteAnnotation(id);
      } catch (err) {
        void fetchAnnotations(diagramId);
        throw err;
      }
    },
    [diagramId, fetchAnnotations],
  );

  // 未統合データストア → オブジェクト統合（既存の import-from-dfd API。冪等）。
  // 成功したら件数をトーストで知らせ、DFD（unlinkedDataStoreCount）とオブジェクト一覧を再取得する。
  const handleIntegrateDataStores = useCallback(async () => {
    setIntegrating(true);
    try {
      const result = await dataObjectApi.importFromDfd(projectId);
      toast({
        title: 'データストアをオブジェクトに統合しました',
        description: `新規作成 ${result.created}件 / DFDノード紐づけ ${result.linked}件`,
      });
      await load();
      await loadDataObjects();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: err instanceof Error ? err.message : 'オブジェクトへの統合に失敗しました',
      });
    } finally {
      setIntegrating(false);
    }
  }, [projectId, toast, load, loadDataObjects]);

  const handleRegenerate = useCallback(async () => {
    setBusy(true);
    try {
      setDiagram(await (flowId ? dfdApi.generateByFlow(flowId) : dfdApi.generateByProject(projectId)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  }, [flowId, projectId]);

  const handleAddNode = useCallback(
    async (body: Partial<DfdNodeModel> & { kind: DfdNodeKind; label: string }) => {
      if (!diagram) return;
      await dfdApi.addNode(diagram.id, body);
      await load();
      // DATA_STORE は backend が同名オブジェクトを get-or-create して自動リンクするため、
      // オブジェクト一覧も再取得してバッジ・セレクタへ即反映する。
      if (body.kind === 'DATA_STORE') await loadDataObjects();
    },
    [diagram, load, loadDataObjects],
  );

  const handleUpdateNode = useCallback(
    async (id: string, patch: Partial<DfdNodeModel>) => {
      await dfdApi.updateNode(id, patch);
      await load();
      // label 変更はリンク済みオブジェクトの rename（衝突時はリンク付け替え）になるため、
      // オブジェクト一覧も再取得して名前のズレを防ぐ。
      if (patch.label !== undefined || patch.dataObjectId !== undefined) await loadDataObjects();
    },
    [load, loadDataObjects],
  );

  const handleDeleteNode = useCallback(
    async (id: string) => {
      await dfdApi.deleteNode(id);
      await load();
    },
    [load],
  );

  // データフロー追加（矢印を引く）。**楽観更新**で、サーバが返した実体（実IDの flow）を
  // ローカル diagram.flows に追記し、ブロッキングな再取得（load）はしない＝矢印作成のたびに
  // リロード/ちらつきしないようにする。失敗時のみ再取得で再同期する。
  const handleAddFlow = useCallback(
    async (body: {
      sourceNodeId: string;
      targetNodeId: string;
      dataItem: string;
      sourceHandle?: string | null;
      targetHandle?: string | null;
    }) => {
      if (!diagram) return;
      try {
        const created = await dfdApi.addFlow(diagram.id, body);
        setDiagram((prev) => (prev ? { ...prev, flows: [...prev.flows, created] } : prev));
      } catch (err) {
        await resync(); // 失敗時のみ再取得で再同期
        throw err;
      }
    },
    [diagram, resync],
  );

  // データフロー更新（ラベル・情報種別・線形状・位置）。**楽観更新**で、サーバが返した
  // 更新後の flow をローカル diagram.flows にマージし、ブロッキングな再取得（load）はしない。
  // フロー更新はノード編集と違い他エンティティ（オブジェクト等）への波及がないため loadDataObjects も不要。
  // 失敗時のみ再取得で再同期する。
  // フローごとの更新リクエスト世代（連打/連続変更で「最後に解決した応答が勝つ」のを防ぐ）。
  const updateFlowGenRef = useRef<Map<string, number>>(new Map());
  const handleUpdateFlow = useCallback(
    async (id: string, patch: Partial<DfdFlowModel>) => {
      const gen = (updateFlowGenRef.current.get(id) ?? 0) + 1;
      updateFlowGenRef.current.set(id, gen);
      // 楽観更新: 先にローカルへ patch を反映（線/pathStyle 変更がサーバ往復を待たず即座に画面へ出る）。
      setDiagram((prev) =>
        prev
          ? { ...prev, flows: prev.flows.map((f) => (f.id === id ? { ...f, ...patch } : f)) }
          : prev,
      );
      try {
        const updated = await dfdApi.updateFlow(id, patch);
        // 自分が最新リクエストのときだけサーバ確定値を反映（古い応答で最新編集を巻き戻さない）。
        if (updateFlowGenRef.current.get(id) !== gen) return;
        setDiagram((prev) =>
          prev ? { ...prev, flows: prev.flows.map((f) => (f.id === id ? updated : f)) } : prev,
        );
      } catch (err) {
        if (updateFlowGenRef.current.get(id) === gen) await resync();
        throw err;
      }
    },
    [resync],
  );

  // データフロー再ルーティング（端点ドラッグで source/target ノード・接続側を付け替え）
  // PATCH /api/dfd-flows/:id で更新。**楽観更新**でローカル diagram.flows を即書き換え、
  // 再取得（load）はしない＝矢印付け替えのたびにリロード/ちらつきしないようにする。
  // 失敗時のみ再取得で巻き戻す。
  const handleReconnectFlow = useCallback(
    async (
      dataFlowId: string,
      next: {
        sourceNodeId: string;
        targetNodeId: string;
        sourceHandle?: string | null;
        targetHandle?: string | null;
      },
    ) => {
      setDiagram((prev) =>
        prev
          ? {
              ...prev,
              flows: prev.flows.map((f) =>
                f.id === dataFlowId
                  ? {
                      ...f,
                      sourceNodeId: next.sourceNodeId,
                      targetNodeId: next.targetNodeId,
                      sourceHandle: next.sourceHandle ?? null,
                      targetHandle: next.targetHandle ?? null,
                    }
                  : f,
              ),
            }
          : prev,
      );
      try {
        await dfdApi.updateFlow(dataFlowId, {
          sourceNodeId: next.sourceNodeId,
          targetNodeId: next.targetNodeId,
          sourceHandle: next.sourceHandle ?? null,
          targetHandle: next.targetHandle ?? null,
        });
      } catch (err) {
        await resync(); // 失敗時のみ再取得で巻き戻し
        throw err;
      }
    },
    [resync],
  );

  const handleDeleteFlow = useCallback(
    async (id: string) => {
      await dfdApi.deleteFlow(id);
      await load();
    },
    [load],
  );

  const handleSavePositions = useCallback(
    async (positions: { id: string; positionX: number; positionY: number }[]) => {
      if (!diagram) return;
      // 楽観更新（再取得で fitView がリセットされ位置が飛ぶのを防ぐ）
      setDiagram((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((n) => {
                const p = positions.find((q) => q.id === n.id);
                return p ? { ...n, positionX: p.positionX, positionY: p.positionY } : n;
              }),
            }
          : prev,
      );
      try {
        await dfdApi.savePositions(diagram.id, positions);
      } catch (err) {
        await resync();
        throw err;
      }
    },
    [diagram, resync],
  );

  // FUNCTION ノード → 第2レベル（その業務フローのDFD）へドリルダウン
  const handleFunctionOpen = useCallback(
    (refFlowId: string) => {
      router.push(`${base}?flow=${encodeURIComponent(refFlowId)}`);
    },
    [base, router],
  );

  const isEmpty = !diagram || diagram.nodes.length === 0;
  const summary = diagrams.find((d) => d.id === diagram?.id);
  const name = diagram ? dfdName(summary ?? diagram) : flowId || extraId ? 'DFD' : 'プロジェクト全体';
  // 全体の図と業務フローの図は、中身が空なら「業務フローから作る」を先に見せる
  const needsGenerate = isEmpty && !extraId;

  return (
    <CanvasPage
      title={
        <>
          <span className="shrink-0 text-gray-500">DFD</span>
          <DfdPicker
            current={name}
            currentId={diagram?.id ?? null}
            diagrams={diagrams}
            onSelect={(d) =>
              router.push(
                d.kind === 'MAIN' ? base : d.kind === 'FLOW' ? `${base}?flow=${d.flowId}` : `${base}?diagram=${d.id}`,
              )
            }
          />
        </>
      }
      help={
        flowId
          ? '1つの業務フローの作業を「処理」として描き、社外・他部署やオブジェクトとのデータの受け渡しを表します。'
          : extraId
            ? '自由に描けるDFDです。業務の範囲やシステムごとに分けて、何枚でも作れます。'
            : 'プロジェクトの業務フローを「処理」として並べ、フロー間のデータの受け渡しを1枚で見渡す図です。処理をダブルクリックすると、その業務フローの図へ移ります。'
      }
      backHref={flowId || extraId ? base : `/dashboard/projects/${projectId}`}
      backLabel={flowId || extraId ? 'プロジェクト全体のDFD' : 'プロジェクトへ戻る'}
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
          {flowId && (
            <Button asChild variant="ghost" size="sm" className="h-8 px-2 text-xs text-gray-600">
              <Link href={`/dashboard/projects/${projectId}/flows/${flowId}`} aria-label="業務フローを開く" title="業務フローを開く">
                <GitBranch className="h-4 w-4" />
                <span className="ml-1 hidden sm:inline">業務フローを開く</span>
              </Link>
            </Button>
          )}
          {canEdit && (
            <Button size="sm" onClick={() => setDialog('create')} className="h-8 bg-blue-600 px-2.5 text-xs hover:bg-blue-700">
              <Plus className="mr-1 h-4 w-4" />
              新しいDFD
            </Button>
          )}
          {canEdit && !extraId && (
            <HeaderMenuAction
              label="業務フローから作り直す"
              hint="手で足したものと位置は残ります"
              icon={RotateCw}
              disabled={busy || loading}
              onSelect={() => void handleRegenerate()}
            />
          )}
          {canEdit && extraId && diagram && (
            <>
              <HeaderMenuAction label="図の名前を変える" icon={Pencil} onSelect={() => setDialog('rename')} />
              <HeaderMenuAction label="この図を削除" icon={Trash2} order={90} onSelect={() => setDialog('delete')} />
            </>
          )}
          <HowToPanel
            title="DFDの使い方"
            steps={[
              '左上の図の名前か、左のメニューの「DFD」を開くと、このプロジェクトのDFDを切り替えられます。「新しいDFD」で何枚でも増やせます。',
              '上の帯の「処理」「外部実体」「オブジェクト」で要素を足し、4辺の点をドラッグしてデータの流れをつなぎます。',
              '矢印をダブルクリックすると、流れるデータの名前を書けます。矢印を選ぶと、流れる帳票を選べます。',
              '全体の図では、処理をダブルクリックすると、その業務フローの図へ移ります。',
              '業務フローを直したあとは、「…」の「業務フローから作り直す」で図に反映します。',
              '「一覧表」でデータの流れを表で確認できます。帳票は「帳票（input/output）」で編集します。',
              '「…」から、画像での保存・共有・書き出しができます。',
            ]}
          />
          <ManualButton feature="dfd" />
          {diagram && (
            <ShareLinkDialog
              projectId={projectId}
              kind="DFD"
              targetId={diagram.id}
              viewerPath="/share/dfd"
              canEdit={canEdit}
              buttonSize="sm"
            />
          )}
          <ExportImportButton
            label={`DFD（${name}）`}
            fileBaseName={flowId ? 'dfd-flow' : extraId ? 'dfd-extra' : 'dfd-project'}
            size="sm"
            canEdit={canEdit}
            withModeChoice={false}
            importHint={`選択した JSON でこの図の中身（ノード・データフロー）を丸ごと置き換えます。JSON に無いノードは、手動で追加したものも自動生成したものも削除されます。機能ノードの ${flowId ? 'refNodeId（業務フローのノードへのリンク）' : 'refFlowId（業務フローへのリンク）'}は自動生成で同じノードを見つけるために使うので、書き換えないでください。このプロジェクトに無い業務フローへのリンクは外して取り込みます。`}
            getExport={() =>
              flowId
                ? entityJsonIo.exportFlowDfd(flowId)
                : extraId
                  ? entityJsonIo.exportDfdDiagram(extraId)
                  : entityJsonIo.exportProjectDfd(projectId)
            }
            onImport={(parsed) =>
              flowId
                ? entityJsonIo.importFlowDfd(flowId, parsed as EntityBundle)
                : extraId
                  ? entityJsonIo.importDfdDiagram(extraId, parsed as EntityBundle)
                  : entityJsonIo.importProjectDfd(projectId, parsed as EntityBundle)
            }
            onDone={() => void load()}
          />
        </>
      }
      notice={
        // 未統合データストア: オブジェクト（共通マスタ）に統合して名前を一元管理する
        canEdit && diagram && diagram.unlinkedDataStoreCount > 0 ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
            <Boxes className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              データストア {diagram.unlinkedDataStoreCount}件が、オブジェクトに登録されていません。統合すると、オブジェクトマップ・ER図と名前がそろいます。
            </span>
            <Button
              size="sm"
              onClick={handleIntegrateDataStores}
              disabled={integrating}
              className="h-7 bg-amber-600 px-2 text-xs text-white hover:bg-amber-700"
            >
              {integrating && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              オブジェクトに統合
            </Button>
          </div>
        ) : null
      }
    >
      {view === 'types' ? (
        <div className="h-full overflow-y-auto p-4">
          <EditGate dim={false}>
            <InformationTypeRegistry projectId={projectId} onInformationTypesChange={setInformationTypes} />
          </EditGate>
        </div>
      ) : loading && !diagram ? (
        // スピナーは初回ロード（diagram 未取得）のみ。リフェッチでは DfdCanvas を残し、拡大率を保つ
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
      ) : needsGenerate ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <p className="text-gray-600">
            {flowId ? 'この業務フロー' : 'プロジェクト全体'}のDFDは、まだありません。
            {!canEdit && '編集できる人に作成を依頼してください。'}
          </p>
          {canEdit && (
            <Button onClick={handleRegenerate} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Network className="mr-2 h-4 w-4" />}
              業務フローから作る
            </Button>
          )}
        </div>
      ) : view === 'diagram' && diagram ? (
        <DfdCanvas
          diagram={diagram}
          projectId={projectId}
          informationTypes={informationTypes}
          dataObjects={dataObjects}
          onAddNode={ro(handleAddNode)}
          onUpdateNode={ro(handleUpdateNode)}
          onDeleteNode={ro(handleDeleteNode)}
          onAddFlow={ro(handleAddFlow)}
          onUpdateFlow={ro(handleUpdateFlow)}
          onReconnectFlow={ro(handleReconnectFlow)}
          onDeleteFlow={ro(handleDeleteFlow)}
          onSavePositions={ro(handleSavePositions)}
          onRegenerate={extraId ? undefined : ro(handleRegenerate)}
          onFunctionOpen={flowId ? undefined : handleFunctionOpen}
          annotations={annotations}
          onAddAnnotation={ro(handleAddAnnotation)}
          onUpdateAnnotation={ro(handleUpdateAnnotation)}
          onDeleteAnnotation={ro(handleDeleteAnnotation)}
        />
      ) : diagram ? (
        <div className="h-full overflow-y-auto p-4">
          <DataFlowTable diagram={diagram} informationTypes={informationTypes} />
        </div>
      ) : null}

      {dialog === 'create' && (
        <DfdNameDialog
          mode="create"
          copyable={!isEmpty}
          onClose={() => setDialog(null)}
          onSubmit={async (title, copy) => {
            const created = await dfdApi.create(projectId, { title, ...(copy && diagram ? { copyFromId: diagram.id } : {}) });
            router.push(`${base}?diagram=${created.id}`);
          }}
        />
      )}
      {dialog === 'rename' && diagram && (
        <DfdNameDialog
          mode="rename"
          initialTitle={diagram.title ?? ''}
          onClose={() => setDialog(null)}
          onSubmit={async (title) => {
            await dfdApi.rename(diagram.id, title);
            setDiagram((prev) => (prev ? { ...prev, title } : prev));
            await loadDiagrams();
          }}
        />
      )}
      {dialog === 'delete' && diagram && (
        <DfdDeleteDialog
          name={name}
          nodeCount={diagram.nodes.length}
          onClose={() => setDialog(null)}
          onSubmit={async () => {
            await dfdApi.remove(diagram.id);
            router.push(base);
          }}
        />
      )}
    </CanvasPage>
  );
}
