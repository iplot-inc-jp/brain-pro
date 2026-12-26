'use client';

/**
 * フロー階層マップ — 業務フローの親子（ドリルダウン）関係を一望できるマップ。
 *
 * 各フローを1枚のカード（カスタムノード）として描き、親フロー → 子フローを
 * 曲線エッジで結ぶ。「どのノードから派生したか（originNodeLabel）」は子のカードに
 * 書く。レイアウトは dagre 等の外部依存に頼らず、純粋な再帰ツリー
 * レイアウト関数で決定的に算出する（x = depth 列、y = 兄弟を縦に詰める）。
 */

import { useState, useEffect, useCallback, useMemo, memo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  type Node,
  type Edge,
  type NodeProps,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Loader2, GitFork, Layers, CornerDownRight } from 'lucide-react';
import { CanvasPage, CanvasToolbar, ToolButton } from '@/components/ui/canvas-page';
import { FLOW_FIT, FlowZoomBar } from '@/components/diagram/ZoomBar';
import { MAX_ZOOM, MIN_ZOOM } from '@/components/diagram/view-zoom';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { Button } from '@/components/ui/button';
import { FULL_SCREEN_CLASS, useFullScreen } from '@/components/ui/full-screen';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

// ===========================================
// 型（バックエンド GET /tree のフラット配列）
// ===========================================

type FlowKind = 'ASIS' | 'TOBE';
type FlowConfidence = 'HYPOTHESIS' | 'CONFIRMED';

type FlowTreeItem = {
  id: string;
  name: string;
  kind: FlowKind;
  confidence: FlowConfidence;
  depth: number;
  parentId: string | null;
  folderId: string | null;
  subProjectId: string | null;
  nodeCount: number;
  originNodeId: string | null;
  originNodeLabel: string | null;
};

// React Flow ノードに載せるデータ
type FlowCardData = {
  item: FlowTreeItem;
  hovered: boolean;
  dimmed: boolean;
  onOpen: (id: string) => void;
  onHover: (id: string | null) => void;
};

// ===========================================
// レイアウト（外部依存なし・決定的な再帰ツリーレイアウト）
//
// x = depth * COL_GAP（深さで列を決める）。
// y = 各部分木に縦の帯（band）を割り当て、兄弟が重ならないよう上から詰める。
//     親は自分の子の中央に配置する（葉は順に縦に積む）。
// 複数ルートにも対応（ルートを縦に連結して配置）。
// ===========================================

const CARD_W = 230;
const CARD_H = 96;
const COL_GAP = 290; // depth ごとの水平間隔（カード幅 + 余白）
const ROW_GAP = 28; // 葉ノード間の最小垂直間隔

type LayoutResult = Map<string, { x: number; y: number }>;

/**
 * 親→子の隣接マップから座標を求める純粋関数。
 * @param rootIds   parentId が null（または親不在）のフロー ID 群
 * @param childrenOf  flowId → 子フロー ID[] の隣接マップ（描画順にソート済み想定）
 */
// Next.js の page.tsx は default 以外の named export を許さない（build エラーになる）。
// この関数はこのファイル内専用なので export しない（外部からの import は無し）。
function computeHierarchyLayout(
  rootIds: string[],
  childrenOf: Map<string, string[]>,
): LayoutResult {
  const pos: LayoutResult = new Map();
  // 葉を縦に積むためのカーソル（割り当て済み下端の次の位置）
  let cursorY = 0;

  const place = (id: string, depth: number): number => {
    const x = depth * COL_GAP;
    const children = childrenOf.get(id) ?? [];

    if (children.length === 0) {
      const y = cursorY;
      cursorY += CARD_H + ROW_GAP;
      pos.set(id, { x, y });
      return y;
    }

    // 子を先に配置し、その中央に親を置く（部分木を縦の帯として確保）。
    const childYs = children.map((cid) => place(cid, depth + 1));
    const y = (childYs[0] + childYs[childYs.length - 1]) / 2;
    pos.set(id, { x, y });
    return y;
  };

  for (const rootId of rootIds) {
    place(rootId, 0);
    // ルート間に1行ぶんの余白を空けて視覚的に分離
    cursorY += ROW_GAP;
  }

  return pos;
}

// ===========================================
// カスタムノード（フローカード）
// ===========================================

const KIND_STYLE: Record<
  FlowKind,
  { ring: string; chip: string; bar: string; icon: string }
> = {
  ASIS: {
    ring: 'border-amber-300',
    chip: 'bg-amber-100 text-amber-700',
    bar: 'bg-amber-400',
    icon: 'text-amber-500',
  },
  TOBE: {
    ring: 'border-emerald-300',
    chip: 'bg-emerald-100 text-emerald-700',
    bar: 'bg-emerald-500',
    icon: 'text-emerald-500',
  },
};

const FlowCard = memo(function FlowCard({ data }: NodeProps) {
  const d = data as unknown as FlowCardData;
  const { item, hovered, dimmed } = d;
  const kind = item.kind ?? 'ASIS';
  const style = KIND_STYLE[kind];

  return (
    <div
      onMouseEnter={() => d.onHover(item.id)}
      onMouseLeave={() => d.onHover(null)}
      onClick={() => d.onOpen(item.id)}
      style={{ width: CARD_W, minHeight: CARD_H }}
      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border-2 bg-white text-left shadow-sm transition-all ${
        hovered
          ? 'border-blue-500 shadow-lg ring-2 ring-blue-200'
          : `${style.ring} hover:shadow-md`
      } ${dimmed ? 'opacity-40' : 'opacity-100'}`}
      title="クリックでこのフローを開く"
    >
      <Handle type="target" position={Position.Left} className="!bg-gray-300" />
      <Handle type="source" position={Position.Right} className="!bg-gray-300" />

      {/* 種別カラーバー */}
      <div className={`h-1.5 w-full ${style.bar}`} />

      <div className="flex flex-1 flex-col gap-1.5 px-3 py-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <GitFork className={`h-3.5 w-3.5 shrink-0 ${style.icon}`} />
            <span className="truncate text-sm font-bold leading-snug text-gray-900">
              {item.name || '（無題のフロー）'}
            </span>
          </div>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${style.chip}`}
          >
            {kind}
          </span>
        </div>

        {/* 派生元ノードのキャプション（◯◯ から） */}
        {item.originNodeLabel && (
          <div className="flex items-center gap-1 text-[11px] text-indigo-500">
            <CornerDownRight className="h-3 w-3 shrink-0" />
            <span className="truncate" title={`「${item.originNodeLabel}」から派生`}>
              {item.originNodeLabel} から
            </span>
          </div>
        )}

        <div className="mt-auto flex items-center gap-3 text-[11px] text-gray-500">
          <span className="inline-flex items-center gap-1">
            <Layers className="h-3 w-3" />
            {item.nodeCount} ノード
          </span>
          {item.confidence === 'HYPOTHESIS' && (
            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-600">
              仮説
            </span>
          )}
        </div>
      </div>
    </div>
  );
});

const nodeTypes = { flowCard: FlowCard };

// ===========================================
// ページ本体
// ===========================================

function FlowHierarchyMap() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;

  const [items, setItems] = useState<FlowTreeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [howToOpen, setHowToOpen] = useState(false);
  useKeyboardShortcuts([{ combo: 'shift+/', handler: () => setHowToOpen(true) }]);
  const { fitView } = useReactFlow();
  const fullScreen = useFullScreen(() => void fitView({ ...FLOW_FIT, duration: 200 }));

  const getHeaders = useCallback(() => {
    const token = localStorage.getItem('accessToken');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchTree = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(
        `${API_URL}/api/business-flows/project/${projectId}/tree`,
        { headers: getHeaders() },
      );
      if (!res.ok) throw new Error('フロー階層の取得に失敗しました');
      const data: FlowTreeItem[] = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '不明なエラーが発生しました');
    } finally {
      setLoading(false);
    }
  }, [projectId, getHeaders]);

  useEffect(() => {
    if (projectId) fetchTree();
  }, [projectId, fetchTree]);

  const openFlow = useCallback(
    (id: string) => {
      router.push(`/dashboard/projects/${projectId}/flows/${id}`);
    },
    [router, projectId],
  );

  // ハイライト対象: ホバー中のカード + その親 + 直接の子（関係する系統を強調）
  const relatedIds = useMemo(() => {
    if (!hoveredId) return null;
    const byId = new Map(items.map((it) => [it.id, it]));
    const set = new Set<string>([hoveredId]);
    const cur = byId.get(hoveredId);
    if (cur?.parentId && byId.has(cur.parentId)) set.add(cur.parentId);
    for (const it of items) if (it.parentId === hoveredId) set.add(it.id);
    return set;
  }, [hoveredId, items]);

  // React Flow ノード / エッジ生成
  const { rfNodes, rfEdges } = useMemo<{ rfNodes: Node[]; rfEdges: Edge[] }>(() => {
    if (items.length === 0) return { rfNodes: [], rfEdges: [] };

    const validIds = new Set(items.map((it) => it.id));

    // 親→子の隣接マップ（depth → name で安定ソート）。
    // parentId が不在/無効なフローはルートとして扱う。
    const childrenOf = new Map<string, string[]>();
    const rootIds: string[] = [];
    const sorted = [...items].sort((a, b) =>
      a.depth !== b.depth ? a.depth - b.depth : a.name.localeCompare(b.name, 'ja'),
    );
    for (const it of sorted) {
      const parent = it.parentId && validIds.has(it.parentId) ? it.parentId : null;
      if (parent === null) {
        rootIds.push(it.id);
      } else {
        const list = childrenOf.get(parent) ?? [];
        list.push(it.id);
        childrenOf.set(parent, list);
      }
    }

    const layout = computeHierarchyLayout(rootIds, childrenOf);

    const nodes: Node[] = items.map((it) => {
      const hovered = hoveredId === it.id;
      const dimmed = relatedIds !== null && !relatedIds.has(it.id);
      return {
        id: it.id,
        type: 'flowCard',
        position: layout.get(it.id) ?? { x: it.depth * COL_GAP, y: 0 },
        data: {
          item: it,
          hovered,
          dimmed,
          onOpen: openFlow,
          onHover: setHoveredId,
        } as unknown as Record<string, unknown>,
        draggable: false,
        width: CARD_W,
        height: CARD_H,
      };
    });

    const edges: Edge[] = items
      .filter((it) => it.parentId && validIds.has(it.parentId))
      .map((it) => {
        const active =
          relatedIds === null ||
          (relatedIds.has(it.id) && relatedIds.has(it.parentId as string));
        return {
          id: `e-${it.parentId}-${it.id}`,
          source: it.parentId as string,
          target: it.id,
          type: 'default', // ベジェ曲線
          animated: active,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: active ? '#2563eb' : '#cbd5e1',
            width: 16,
            height: 16,
          },
          style: {
            stroke: active ? '#2563eb' : '#cbd5e1',
            strokeWidth: active ? 2 : 1.5,
            opacity: active ? 1 : 0.5,
          },
        } as Edge;
      });

    return { rfNodes: nodes, rfEdges: edges };
  }, [items, hoveredId, relatedIds, openFlow]);

  return (
    <CanvasPage
      title="フロー階層マップ"
      help="業務フローの親子関係を1枚で見渡す図です。左の親フローから、右の詳細フロー（子）へ矢印でつながります。カードを押すと、その業務フローを開きます。"
      backHref={`/dashboard/projects/${projectId}/flows`}
      backLabel="業務フロー一覧に戻る"
      actions={
        <>
          <HowToPanel
            title="フロー階層マップの使い方"
            open={howToOpen}
            onOpenChange={setHowToOpen}
            steps={[
              'カード1枚が1つの業務フローです。右へ行くほど、くわしいフローになります。',
              '子フローは、業務フローの図でノードを右クリックし「詳細フロー作成」を選ぶと作られ、ここで親とつながります。',
              'カードの「◯◯ から」は、親フローのどのノードをくわしくしたものかを表します。',
              'カードにマウスを乗せると、その親と子が目立ちます。',
              'カードを押すと、その業務フローを開きます。',
            ]}
            shortcuts={[{ keys: 'Shift+/（?）', desc: 'この操作方法を開く' }]}
          />
        </>
      }
      notice={
        error ? (
          <p role="alert" className="shrink-0 border-b border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">
            {error}
          </p>
        ) : null
      }
    >
      {loading ? (
        <div className="flex h-full items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
        </div>
      ) : items.length > 0 ? (
        <div className={`flex flex-col ${fullScreen.on ? FULL_SCREEN_CLASS : 'h-full'}`}>
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={nodeTypes}
            fitView
            fitViewOptions={FLOW_FIT}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            panOnScroll
            zoomOnScroll={false}
            proOptions={{ hideAttribution: true }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            onPaneClick={() => setHoveredId(null)}
            className="min-h-0 flex-1"
          >
            <Background color="#e2e8f0" gap={22} />
            <FlowZoomBar fullScreen={fullScreen} />
            <MiniMap
              className="!mb-16 hidden rounded-lg border border-gray-200 bg-white shadow-sm lg:block"
              nodeColor={(n) => {
                const d = n.data as unknown as FlowCardData | undefined;
                return (d?.item?.kind ?? 'ASIS') === 'TOBE' ? '#34d399' : '#fbbf24';
              }}
              maskColor="rgba(0,0,0,0.04)"
            />
          </ReactFlow>
        </div>
      ) : (
        !error && <EmptyState projectId={projectId} router={router} />
      )}
    </CanvasPage>
  );
}

// ===========================================
// 空状態（フローが1つも無い）
// ===========================================

function EmptyState({
  projectId,
  router,
}: {
  projectId: string;
  router: ReturnType<typeof useRouter>;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-blue-50">
        <GitFork className="h-8 w-8 text-blue-400" />
      </div>
      <p className="text-base font-semibold text-gray-700">まだフローがありません</p>
      <p className="max-w-md text-sm leading-relaxed text-gray-500">
        まずは業務フローを作成しましょう。フローのスイムレーン図で
        <span className="font-medium text-gray-700">ノードを右クリック</span>
        し「詳細フロー作成」を選ぶと、そのノードを掘り下げる<span className="font-medium text-gray-700">詳細フロー（子フロー）</span>
        が作られ、ここに親子のつながりが表示されます。
      </p>
      <Button
        className="mt-1 bg-blue-600 hover:bg-blue-700"
        onClick={() => router.push(`/dashboard/projects/${projectId}/flows`)}
      >
        業務フロー一覧へ
      </Button>
    </div>
  );
}

export default function FlowHierarchyPage() {
  return (
    <ReactFlowProvider>
      <FlowHierarchyMap />
    </ReactFlowProvider>
  );
}
