'use client';

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  memo,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'next/navigation';
import { usePageHistory } from '@/components/history/page-history';
import Link from 'next/link';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  Handle,
  NodeToolbar,
  Position,
  BaseEdge,
  EdgeLabelRenderer,
  MarkerType,
  getSmoothStepPath,
  getBezierPath,
  useNodesState,
  useReactFlow,
  SelectionMode,
  type Node,
  type Edge,
  type NodeChange,
  type NodeProps,
  type EdgeProps,
} from '@xyflow/react';
import { computeTreeLayout } from '@/lib/issue-tree-layout';
import '@xyflow/react/dist/style.css';
import { Button } from '@/components/ui/button';
import { PanelResizer } from '@/components/ui/panel-resizer';
import { CanvasPage, CanvasToolbar, SEGMENTED, ToolButton, ToolSeparator, segmentClass } from '@/components/ui/canvas-page';
import { FLOW_FIT, FlowZoomBar } from '@/components/diagram/ZoomBar';
import { MAX_ZOOM, MIN_ZOOM } from '@/components/diagram/view-zoom';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Loader2,
  Pencil,
  AlertCircle,
  Plus,
  Trash2,
  X,
  FileText,
  HelpCircle,
  Lightbulb,
  Target,
  RefreshCw,
  Sparkles,
  ListChecks,
  Search,
  ExternalLink,
  Unlink,
  Spline,
  Waypoints,
  LayoutGrid,
  ClipboardCheck,
  Boxes,
  BarChart3,
  CheckCircle2,
  MoreHorizontal,
  Wand2,
  ListPlus,
  FoldHorizontal,
  UnfoldHorizontal,
  GitMerge,
} from 'lucide-react';
import {
  parseIssueMarkdown,
  toImportNodes,
  type Verification,
  type Recommendation,
} from '@/lib/issue-markdown';
import { FULL_SCREEN_CLASS, useFullScreen } from '@/components/ui/full-screen';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { ShareLinkDialog } from '@/components/share/ShareLinkDialog';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { AiSuggestDialog } from '@/components/issue-trees/ai-suggest-dialog';
import type { KnownItem } from '@/lib/known-items';
import { LinkTasksDialog } from '@/components/issue-trees/link-tasks-dialog';
import { MergeTreeDialog } from '@/components/issue-trees/merge-tree-dialog';
import { TaskCard, type TaskCardData } from '@/components/issue-trees/task-card';
import { PickField } from '@/components/ui/pick-field';
import { chainGaps, isActionKind, movableUnder } from '@/lib/issue-tree-tasks';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { EditGate } from '@/components/edit-gate';
import { useReadOnly } from '@/components/read-only-context';
import { createKeyedQueue } from '@/lib/keyed-queue';
import { ExportImportButton } from '@/components/io/ExportImportButton';
import { entityJsonIo, type EntityBundle } from '@/lib/io';
import { IdeationAssistDialog } from '@/components/issue-trees/ideation-assist-dialog';
import {
  tasksApi,
  taskStatusLabels,
  type Task,
  type TasksResponse,
  API_URL as TASKS_API_URL,
} from '@/lib/tasks';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

// ===========================================
// 型
// ===========================================

import {
  KIND_CONFIG,
  PATTERN_META,
  ISSUE_NODE_KINDS,
  ROOT_PRIMARY_KIND,
  rootKindForPattern,
  allowedChildKinds,
  rootAllowedKinds,
  childKindForPattern,
  patternFromLegacyType,
  shownPattern,
  legacyTreeTypeForPattern,
  computeRollups,
  computeDimmedNodeIds,
  type IssueNodeKind,
  type IssueTreePattern,
  type ChildAddButton,
  type Rollup,
} from '@/lib/issue-tree-patterns';

type BackendNode = {
  id: string;
  treeId: string;
  parentId: string | null;
  depth: number;
  order: number;
  label: string;
  kind: IssueNodeKind;
  verification: Verification;
  recommendation: Recommendation;
  evidence: string | null;
  rootCauseNodeId: string | null;
  metadata: Record<string, unknown> | null;
};

type IssueTree = {
  id: string;
  projectId: string;
  pattern?: IssueTreePattern;
  type?: 'WHY' | 'SOLUTION';
  name: string;
  rootQuestion: string | null;
  nodes: BackendNode[];
};


// React Flow ノードに載せるデータ
type MindNodeData = {
  canEdit: boolean;
  node: BackendNode | null; // null = ルートの問い（仮想ノード）
  isRoot: boolean;
  rootQuestion: string;
  pattern: IssueTreePattern;
  selected: boolean;
  taskCount: number;
  /**
   * 打ち手の「採用」連動グレーアウト。
   * 同じ親配下の打ち手系兄弟（OPTION/COUNTERMEASURE）に ADOPT(採用) が1つでもあるとき、
   * 自身が ADOPT でない打ち手系ノードは true（淡色＝選ばれていない／不採用扱い）。
   * ルート・非打ち手ノードは常に false。
   */
  dimmed: boolean;
  /** verification 集約バッジ（POINT/ISSUE 等の収束表示用。無ければ null） */
  rollup: Rollup | null;
  onSelect: (id: string | null) => void;
  onSelectRoot: () => void;
  onAddChild: (parentId: string | null, kind: IssueNodeKind, label: string) => void;
  onIdeate: (id: string | null) => void;
  /** AIで候補生成（生成AIアシスト）。kind を渡すと、その種別の候補を頼む */
  onAiSuggest: (id: string | null, kind?: IssueNodeKind) => void;
  /** このパターンの開始例（example.children）を子として一括挿入 */
  onInsertExample: (id: string | null) => void;
  onDelete: (id: string) => void;
};

const ROOT_ID = '__root__';

// ===========================================
// kind / verification / recommendation の表示メタ
// ===========================================

type TaskFlavor = { verb: string; titlePrefix: string; chip: string; icon: typeof Search };

// タスク化できる種別の「タスク観点」メタ。
// CAUSE（なぜ）/VERIFICATION → 調査タスク（amber）、ACTION/COUNTERMEASURE/OPTION → 実行タスク（blue）。
const INVESTIGATE_FLAVOR: TaskFlavor = {
  verb: '調査タスクを作成',
  titlePrefix: '調査',
  chip: 'bg-amber-50 text-amber-700 border-amber-200',
  icon: Search,
};
const EXECUTE_FLAVOR: TaskFlavor = {
  verb: '実行タスクを作成',
  titlePrefix: '実行',
  chip: 'bg-blue-50 text-blue-700 border-blue-200',
  icon: ListChecks,
};
const KIND_TASK_FLAVOR: Partial<Record<IssueNodeKind, TaskFlavor>> = {
  CAUSE: INVESTIGATE_FLAVOR,
  VERIFICATION: INVESTIGATE_FLAVOR,
  COUNTERMEASURE: EXECUTE_FLAVOR,
  OPTION: EXECUTE_FLAVOR,
  ACTION: EXECUTE_FLAVOR,
};

// 種別ごとのアイコン。
const KIND_ICON: Record<IssueNodeKind, typeof HelpCircle> = {
  ISSUE: HelpCircle,
  POINT: Search,
  HYPOTHESIS: Lightbulb,
  VERIFICATION: ListChecks,
  RESULT: ClipboardCheck,
  CAUSE: Lightbulb,
  COUNTERMEASURE: Target,
  ELEMENT: Boxes,
  OPTION: Lightbulb,
  ACTION: ListChecks,
  METRIC: BarChart3,
};

const VERIFY_META: Record<Verification, { label: string; cls: string }> = {
  CONFIRMED: { label: '○ 確定', cls: 'border-green-300 bg-green-50 text-green-700' },
  REJECTED: { label: '× 否定', cls: 'border-red-300 bg-red-50 text-red-700' },
  UNKNOWN: { label: '△ 未確認', cls: 'border-gray-300 bg-gray-100 text-gray-600' },
  NEEDS_HEARING: { label: '? 要ヒアリング', cls: 'border-amber-300 bg-amber-50 text-amber-700' },
  NA: { label: '—', cls: 'border-gray-200 bg-gray-50 text-gray-400' },
};

const RECO_META: Record<Recommendation, { label: string; cls: string }> = {
  ADOPT: { label: '採用', cls: 'border-emerald-300 bg-emerald-50 text-emerald-700' },
  HOLD: { label: '保留', cls: 'border-amber-300 bg-amber-50 text-amber-700' },
  REJECT: { label: '不採用', cls: 'border-red-300 bg-red-50 text-red-700' },
  NA: { label: '—', cls: 'border-gray-200 bg-gray-50 text-gray-400' },
};

const VERIFY_OPTIONS: Verification[] = [
  'CONFIRMED',
  'REJECTED',
  'UNKNOWN',
  'NEEDS_HEARING',
  'NA',
];
const RECO_OPTIONS: Recommendation[] = ['ADOPT', 'HOLD', 'REJECT', 'NA'];
// 種別変更セレクト: 全 kind（取り違え救済）。配置の強制バリデーションはしない。
const KIND_OPTIONS: IssueNodeKind[] = ISSUE_NODE_KINDS;

// ===========================================
// レイアウト計算（外部依存なし・決定的 左→右 ツリー）
// ===========================================

// 「距離を空ける/狭める」の間隔係数の範囲（配置は lib/issue-tree-layout.ts）。
const SPACING_MIN = 0.6;
const SPACING_MAX = 1.8;
const SPACING_STEP = 0.2;
const SPACING_DEFAULT = 1.0;
/** つながりの抜けを知らせる札 */
const GAP_CHIP =
  'inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md border border-amber-300 bg-amber-50 px-2 text-xs font-medium text-amber-800 enabled:hover:bg-amber-100';
const clampSpacing = (s: number) =>
  Math.min(SPACING_MAX, Math.max(SPACING_MIN, Math.round(s * 100) / 100));

// ===========================================
// カスタムノード
// ===========================================

/**
 * ノード kind と pattern から「種別連動の追加ボタン」を決める（spec D）。
 * ISSUE ルートはパターンに合う主要 kind を上位に出しつつ全種別を提供。
 * それ以外は KIND_CONFIG.childAddButtons（種別連動・再帰）をそのまま使う。
 */
function addButtonsFor(kind: IssueNodeKind, pattern: IssueTreePattern): ChildAddButton[] {
  if (kind !== 'ISSUE') return KIND_CONFIG[kind].childAddButtons;
  const base = KIND_CONFIG.ISSUE.childAddButtons;
  const primary = ROOT_PRIMARY_KIND[pattern];
  // primary 指定の順に並べ替え、残りを後ろに。
  const rank = (k: IssueNodeKind) => {
    const i = primary.indexOf(k);
    return i === -1 ? primary.length + 1 : i;
  };
  return [...base].sort((a, b) => rank(a.childKind) - rank(b.childKind));
}

/** AI に頼めること。原因のカードからは、さらに奥の原因と、打ち手の両方を頼める。 */
function aiChoicesFor(kind: IssueNodeKind): { label: string; ask?: IssueNodeKind }[] {
  if (kind === 'CAUSE') return [{ label: 'AIで原因' }, { label: 'AIで打ち手', ask: 'COUNTERMEASURE' }];
  if (kind === 'COUNTERMEASURE' || kind === 'OPTION') return [{ label: 'AIで行動', ask: 'ACTION' }];
  if (kind === 'ACTION') return [{ label: 'AIで行動', ask: 'ACTION' }];
  return [{ label: 'AI候補' }];
}

/** 収束ロールアップの集約バッジ表示メタ。 */
const ROLLUP_META: Record<
  Rollup['status'],
  { label: string; cls: string } | null
> = {
  confirmed: { label: '✓ 検証済', cls: 'border-green-300 bg-green-50 text-green-700' },
  rejected: { label: '× 要再検討', cls: 'border-red-300 bg-red-50 text-red-700' },
  partial: { label: '△ 検証中', cls: 'border-amber-300 bg-amber-50 text-amber-700' },
  none: null,
};

/**
 * ノードの追加ボタン群（spec D/E/F）。
 * - 先頭3件は種別連動チップ。残りの種別連動ボタン＋全 childKind は「他」オーバーフローへ。
 * - 「AI候補」「例を挿入」「発想法」を併設。
 * nodeId は対象（親）ノードID。ルートの問いは null。
 */
function NodeAddControls({
  nodeId,
  kind,
  buttons,
  onAddChild,
  onAiSuggest,
  onInsertExample,
  onIdeate,
}: {
  nodeId: string | null;
  kind: IssueNodeKind;
  buttons: ChildAddButton[];
  onAddChild: (parentId: string | null, kind: IssueNodeKind, label: string) => void;
  onAiSuggest: (id: string | null, kind?: IssueNodeKind) => void;
  onInsertExample: (id: string | null) => void;
  onIdeate: (id: string | null) => void;
}) {
  const primary = buttons.slice(0, 3);
  const overflowConfigured = buttons.slice(3);
  // 「他」: 設定済みの残りボタン + 設定に出ていない全 childKind（救済・自由配置）。
  const shownKinds = new Set(buttons.map((b) => b.childKind));
  const extraKinds = ISSUE_NODE_KINDS.filter((k) => !shownKinds.has(k));
  const hasOverflow = overflowConfigured.length > 0 || extraKinds.length > 0;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {primary.map((b) => (
        <button
          key={b.childKind + b.label}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAddChild(nodeId, b.childKind, b.defaultLabel);
          }}
          className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] hover:brightness-95 ${KIND_CONFIG[b.childKind].chip} border-transparent`}
          title={b.label}
        >
          <Plus className="h-3 w-3" />
          {b.label}
        </button>
      ))}

      {/* 他: 残り全 childKind を追加できるオーバーフローメニュー（F） */}
      {hasOverflow && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              onClick={(e) => e.stopPropagation()}
              className="nodrag nopan inline-flex items-center gap-0.5 rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] text-gray-600 hover:bg-gray-100"
              title="他の種別の子ノードを追加"
            >
              <MoreHorizontal className="h-3 w-3" />他
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            {overflowConfigured.length > 0 && (
              <>
                <DropdownMenuLabel className="text-[11px] text-gray-500">
                  このノードの定番
                </DropdownMenuLabel>
                {overflowConfigured.map((b) => {
                  const Icon = KIND_ICON[b.childKind];
                  return (
                    <DropdownMenuItem
                      key={b.childKind + b.label}
                      onSelect={() => onAddChild(nodeId, b.childKind, b.defaultLabel)}
                      className="gap-2 text-xs"
                    >
                      <Icon className="h-3.5 w-3.5 text-gray-500" />
                      {b.label}
                    </DropdownMenuItem>
                  );
                })}
                {extraKinds.length > 0 && <DropdownMenuSeparator />}
              </>
            )}
            {extraKinds.length > 0 && (
              <>
                <DropdownMenuLabel className="text-[11px] text-gray-500">
                  他の種別で追加（自由配置）
                </DropdownMenuLabel>
                {extraKinds.map((k) => {
                  const kc = KIND_CONFIG[k];
                  const Icon = KIND_ICON[k];
                  return (
                    <DropdownMenuItem
                      key={k}
                      onSelect={() => onAddChild(nodeId, k, `新しい${kc.label}`)}
                      className="gap-2 text-xs"
                    >
                      <Icon className="h-3.5 w-3.5 text-gray-500" />
                      {kc.label}を追加
                    </DropdownMenuItem>
                  );
                })}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {/* AIで候補生成（D）。生成AIは対象ノードが必要なため、ルートの問い(null)では出さない。 */}
      {nodeId !== null &&
        aiChoicesFor(kind).map(({ label, ask }) => (
          <button
            key={label}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAiSuggest(nodeId, ask);
            }}
            className="inline-flex items-center gap-0.5 rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-700 hover:bg-violet-100"
            title="この下に追加する候補をAIが提案"
          >
            <Wand2 className="h-3 w-3" />
            {label}
          </button>
        ))}

      {/* 例を挿入（E） */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onInsertExample(nodeId);
        }}
        className="inline-flex items-center gap-0.5 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700 hover:bg-amber-100"
        title="この型の例を一括追加"
      >
        <ListPlus className="h-3 w-3" />
        例を挿入
      </button>

      {/* 発想法 */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onIdeate(nodeId);
        }}
        className="inline-flex items-center gap-0.5 rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-700 hover:bg-blue-100"
        title="発想法で子ノードに分解"
      >
        <Sparkles className="h-3 w-3" />
        発想法
      </button>
    </div>
  );
}

/** 選んだカードの下に出すボタン。図を縮めても、ボタンの大きさは変わらない。 */
function CardTools({ label, children }: { label: string; children: ReactNode }) {
  return (
    <NodeToolbar isVisible position={Position.Bottom} offset={8}>
      <div
        role="toolbar"
        aria-label={`「${label || '空のカード'}」の操作`}
        className="nodrag nopan flex max-w-[min(42rem,calc(100vw-2rem))] flex-wrap items-center gap-1 rounded-lg border border-gray-200 bg-white p-1.5 shadow-lg [&_button]:min-h-7 [&_button]:text-xs"
      >
        {children}
      </div>
    </NodeToolbar>
  );
}

const MindNode = memo(function MindNode({ data }: NodeProps) {
  const d = data as unknown as MindNodeData;
  const { node, isRoot, pattern, selected } = d;

  if (isRoot) {
    const rootKind = rootKindForPattern(pattern);
    const buttons = addButtonsFor(rootKind, pattern);
    const rollupMeta = d.rollup ? ROLLUP_META[d.rollup.status] : null;
    return (
      <div
        onClick={(e) => {
          e.stopPropagation();
          d.onSelectRoot();
        }}
        className={`relative w-[220px] cursor-pointer rounded-lg border-2 bg-white px-3 py-2.5 shadow-sm transition ${
          selected ? 'border-indigo-500 ring-2 ring-indigo-200' : 'border-indigo-300'
        }`}
      >
        <Handle type="source" position={Position.Right} className="!bg-indigo-400" />
        <div className="mb-1 flex items-center justify-between gap-1">
          <span className="flex items-center gap-1.5 text-[10px] font-semibold text-indigo-600">
            <HelpCircle className="h-3 w-3" />
            ルートの問い
          </span>
          {rollupMeta && (
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${rollupMeta.cls}`}
              title={`配下の検証結果 ${d.rollup!.confirmed}/${d.rollup!.total} ○`}
            >
              {rollupMeta.label}
            </span>
          )}
        </div>
        <div className="text-sm font-bold leading-snug text-gray-900 break-words">
          {d.rootQuestion || '（問い未設定）'}
        </div>
        {d.canEdit && selected && (
          <CardTools label={d.rootQuestion}>
            <NodeAddControls
              nodeId={null}
              kind={rootKind}
              buttons={buttons}
              onAddChild={d.onAddChild}
              onAiSuggest={d.onAiSuggest}
              onInsertExample={d.onInsertExample}
              onIdeate={d.onIdeate}
            />
          </CardTools>
        )}
      </div>
    );
  }

  if (!node) return null;

  const kind: IssueNodeKind = node.kind ?? 'ISSUE';
  const cfg = KIND_CONFIG[kind];
  const Icon = KIND_ICON[kind];
  const showVerify = cfg.affordance === 'verification';
  const showReco = cfg.affordance === 'recommendation';
  const showMetric =
    cfg.affordance === 'metric' &&
    node.metadata != null &&
    node.metadata.value != null &&
    `${node.metadata.value}`.trim() !== '';
  const flavor = KIND_TASK_FLAVOR[kind];
  const TaskIcon = flavor?.icon ?? ListChecks;
  const buttons = addButtonsFor(kind, pattern);
  const rollupMeta = d.rollup ? ROLLUP_META[d.rollup.status] : null;
  // 打ち手の「採用」連動グレーアウト: 同親配下に採用された打ち手があり、
  // 自身が採用でない打ち手系のとき淡色にする（opacity 低下＋彩度を落とす）。
  // 選択中は判別しやすいよう少しだけ復帰させる（選択枠・種別色は保持）。
  const dimmed = d.dimmed;

  return (
    <div
      onClick={(e) => {
        e.stopPropagation();
        d.onSelect(node.id);
      }}
      title={dimmed ? '採用された打ち手があるため不採用扱い（淡色表示）' : undefined}
      className={`relative w-[220px] cursor-pointer rounded-lg border-2 bg-white shadow-sm transition ${
        selected ? 'border-indigo-500 ring-2 ring-indigo-200' : cfg.border
      } ${dimmed ? (selected ? 'opacity-80 grayscale-[60%]' : 'opacity-50 grayscale') : ''}`}
    >
      <Handle type="target" position={Position.Left} className="!bg-gray-300" />
      <Handle type="source" position={Position.Right} className="!bg-gray-300" />
      <div className={`h-1.5 w-full rounded-t-md ${cfg.bar}`} />
      <div className="px-3 py-2">
        <div className="mb-1 flex items-center justify-between gap-1">
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${cfg.chip}`}
          >
            <Icon className="h-3 w-3" />
            {cfg.label}
          </span>
          {showVerify && (
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${VERIFY_META[node.verification ?? 'NA'].cls}`}
            >
              {VERIFY_META[node.verification ?? 'NA'].label}
            </span>
          )}
          {showReco && (
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${RECO_META[node.recommendation ?? 'NA'].cls}`}
            >
              {RECO_META[node.recommendation ?? 'NA'].label}
            </span>
          )}
          {showMetric && (
            <span className="rounded border border-blue-300 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-blue-700">
              {`${node.metadata!.value}`}
            </span>
          )}
        </div>
        <div className="text-sm font-medium leading-snug text-gray-900 break-words">
          {node.label || <span className="text-gray-300">（空）</span>}
        </div>
        {node.evidence && (
          <p className="mt-1 line-clamp-2 text-[11px] text-gray-400">根拠: {node.evidence}</p>
        )}
        {/* 収束ロールアップ: 配下 RESULT の集約（POINT/ISSUE など、自身が RESULT でない時のみ） */}
        {rollupMeta && kind !== 'RESULT' && (
          <div
            className={`mt-1.5 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${rollupMeta.cls}`}
            title={`配下の検証結果 ${d.rollup!.confirmed}/${d.rollup!.total} ○・${d.rollup!.rejected} ×`}
          >
            <CheckCircle2 className="h-3 w-3" />
            {rollupMeta.label}（{d.rollup!.confirmed}/{d.rollup!.total}）
          </div>
        )}
        {d.taskCount > 0 && flavor && (
          <div
            className={`mt-1.5 inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium ${flavor.chip}`}
            title={`${flavor.titlePrefix}タスク ${d.taskCount}件`}
          >
            <TaskIcon className="h-3 w-3" />
            {flavor.titlePrefix}タスク {d.taskCount}
          </div>
        )}
        {d.canEdit && selected && (
          <CardTools label={node.label}>
            <NodeAddControls
              nodeId={node.id}
              kind={kind}
              buttons={buttons}
              onAddChild={d.onAddChild}
              onAiSuggest={d.onAiSuggest}
              onInsertExample={d.onInsertExample}
              onIdeate={d.onIdeate}
            />
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                d.onDelete(node.id);
              }}
              className="ml-auto inline-flex items-center gap-0.5 rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-[10px] text-red-600 hover:bg-red-100"
              title="ノードを削除"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </CardTools>
        )}
      </div>
    </div>
  );
});

const nodeTypes = { mind: MindNode, task: TaskCard };
const taskCardId = (taskId: string) => `task:${taskId}`;

// ===========================================
// カスタムエッジ（親→子の構造リンク）
// ===========================================
//
// イシューツリーのエッジは「親→子」の構造リンクなので、Swimlane の
// EditableEdge のような自由な付け替え・ラベル編集はあえて持たせない。
// ここで足すのは編集に効く最小限だけ:
//   1) 線のどこをクリックしても選択できる（interactionWidth を広く取る）
//   2) 選択中のエッジは「親リンクを外す（＝子ノードをルート直下へ）」操作を出す。
//      これは既存の PUT /nodes/:nodeId { parentId: null } を再利用する非破壊操作で、
//      ノードや配下のサブツリーは削除しない（“切り離し”であって“削除”ではない）。
//   3) 線の形（角ばり smoothstep / 曲線 bezier）は親側の状態でセッション内トグル。
//      永続化フィールドが無いためサーバ保存はしない（見た目のみ）。
//   4) 選択中は子端（子ノード側）に先端アンカーを出す（Swimlane 67e8267 の
//      onTargetAnchorDown をミラー）。アンカーを「何もない所」へドラッグ(=6px超移動)
//      して離すと子ノードをデタッチ（親リンク解除＝ルート直下へ）。上記(2)と同じ
//      既存の PUT { parentId: null } を再利用する非破壊操作で、ノード削除はしない。
//      ※「別ノードへドロップで付け替え」は意図的に未対応。reparent API には
//        直接の自己親チェックしか無く（子孫への付け替えで循環が作れてしまう）、
//        任意ノードへの付け替えは循環リスクがあるため、ここでは空所デタッチのみ。
//      ※ ルート仮想エッジ（parentId=null）は既に親が無いのでアンカーを出さない。

type IssueEdgeShape = 'smoothstep' | 'bezier';

type IssueEdgeData = {
  shape: IssueEdgeShape;
  /** 親リンクを外せるか（ルート直下のエッジは既に親なしなので不可）。 */
  detachable: boolean;
  /** 親リンクを外す（子ノードをルート直下へ移す＝デタッチ）。 */
  onDetach?: (childNodeId: string) => void;
  /** このエッジが指す子ノードID（デタッチ対象）。 */
  childNodeId: string;
};

const IssueEdge = memo(function IssueEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  selected,
  data,
}: EdgeProps) {
  const d = data as unknown as IssueEdgeData;
  const params = { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition };
  const [edgePath, labelX, labelY] =
    d.shape === 'bezier' ? getBezierPath(params) : getSmoothStepPath(params);

  // 先端ドラッグ（デタッチ）用: 開始点(screen)とカーソル位置を保持してゴースト線を描く。
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

  const onDetach = d.onDetach;
  const childNodeId = d.childNodeId;

  // 子端アンカーのドラッグ（Swimlane 67e8267 の onTargetAnchorDown をミラー）。
  // 6px 超の移動で離した時、ドロップ先が「ノードでない（何もない所）」なら子をデタッチ。
  // ※ 付け替え（別ノードへドロップ）は循環リスクのため未対応。ノード上に落ちた場合は何もしない。
  const onAnchorDown = useCallback(
    (e: ReactPointerEvent) => {
      if (!onDetach) return;
      e.stopPropagation();
      e.preventDefault();
      const sx = e.clientX;
      const sy = e.clientY;
      let moved = false;
      dragStartRef.current = { x: sx, y: sy };
      setDragPos({ x: sx, y: sy });
      const move = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) >= 6) moved = true;
        setDragPos({ x: ev.clientX, y: ev.clientY });
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        setDragPos(null);
        dragStartRef.current = null;
        if (!moved) return; // ただのクリックは無視（誤デタッチ防止）
        const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
        const nodeEl = el?.closest('.react-flow__node') as HTMLElement | null;
        // ノードでない所（＝何もない所）に落ちたらデタッチ。ノード上は循環回避のため何もしない。
        if (!nodeEl) onDetach?.(childNodeId);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    },
    [onDetach, childNodeId],
  );

  const dragging = dragPos !== null;

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        // 線が細くても掴みやすいよう、クリック判定の帯を広く取る（線のどこでも選択可能に）。
        interactionWidth={28}
        style={{
          strokeWidth: selected ? 2.5 : 1.5,
          stroke: selected ? '#6366f1' : '#cbd5e1',
        }}
      />
      <EdgeLabelRenderer>
        {/* 選択中のみ「親リンクを外す」ボタンをパス中点に出す。
            ルート直下エッジ（detachable=false）は親が無いので出さない。 */}
        {selected && d.detachable && d.onDetach && (
          <button
            type="button"
            title="親リンクを解除（ルート直下へ移動）"
            onClick={(e) => {
              e.stopPropagation();
              d.onDetach?.(d.childNodeId);
            }}
            style={{
              position: 'absolute',
              transform: `translate(-50%,-50%) translate(${labelX}px,${labelY}px)`,
              pointerEvents: 'all',
            }}
            className="nodrag nopan flex h-5 w-5 items-center justify-center rounded-full border border-indigo-400 bg-white text-indigo-600 shadow-sm transition-all hover:scale-110 hover:bg-indigo-50"
          >
            <Unlink className="h-3 w-3" />
          </button>
        )}
        {/* 子端（子ノード側）の先端アンカー。選択中＆デタッチ可能なエッジだけに出す。
            ドラッグで「何もない所」へ離すと子をデタッチ（親リンク解除）。 */}
        {selected && d.detachable && d.onDetach && (
          <div
            className={`nodrag nopan flex items-center justify-center ${
              dragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
            title="空白部分へドラッグ＆ドロップ: このノードを親から切り離す"
            onPointerDown={onAnchorDown}
            style={{
              position: 'absolute',
              transform: `translate(-50%,-50%) translate(${targetX}px,${targetY}px)`,
              pointerEvents: 'all',
              width: 22,
              height: 22,
            }}
          >
            <span
              className={`block rounded-full ring-2 transition-all ${
                dragging
                  ? 'h-3.5 w-3.5 bg-indigo-500 ring-indigo-300'
                  : 'h-3 w-3 bg-indigo-500/80 ring-indigo-200'
              }`}
            />
          </div>
        )}
      </EdgeLabelRenderer>
      {/* ドラッグ中のゴースト線（デタッチ操作の視覚フィードバック）。最前面・イベント透過。 */}
      {dragging &&
        dragStartRef.current &&
        dragPos &&
        createPortal(
          <svg
            style={{
              position: 'fixed',
              inset: 0,
              width: '100vw',
              height: '100vh',
              pointerEvents: 'none',
              zIndex: 9999,
            }}
          >
            <line
              x1={dragStartRef.current.x}
              y1={dragStartRef.current.y}
              x2={dragPos.x}
              y2={dragPos.y}
              stroke="#6366f1"
              strokeWidth={2}
              strokeDasharray="5 4"
            />
            <circle cx={dragPos.x} cy={dragPos.y} r={5} fill="#6366f1" />
          </svg>,
          document.body,
        )}
    </>
  );
});

const edgeTypes = { issue: IssueEdge };

// ===========================================
// ページ
// ===========================================

function IssueTreeMindMap() {
  const params = useParams();
  const projectId = params.projectId as string;
  const treeId = params.treeId as string;
  const { canEdit } = useReadOnly();

  const [tree, setTree] = useState<IssueTree | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [editingName, setEditingName] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 枝が何本もあるときの「ルートの問い」（保存されたノードではない）を選んでいるか
  const [rootSelected, setRootSelected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // 選択中のエッジ（親→子リンク）。Delete でデタッチ、選択中は外すボタンを出す。
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  // ノードを選んだら矢印の選択は解除する（Delete は矢印の選択を優先するため、
  // 残っていると、選んだノードではなく前に選んだ矢印の方が切り離されてしまう）
  const selectNode = useCallback((id: string | null) => {
    setSelectedId(id);
    setRootSelected(false);
    setSelectedEdgeId(null);
  }, []);
  const selectRoot = useCallback(() => {
    selectNode(null);
    setRootSelected(true);
  }, [selectNode]);
  // 線の形（角ばり / 曲線）。ツリーごとに localStorage 永続化（flow の向き永続化と同様）。
  const [edgeShape, setEdgeShape] = useState<IssueEdgeShape>('smoothstep');
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const v = window.localStorage.getItem('issue-tree-edge-shape-' + treeId);
    if (v === 'bezier' || v === 'smoothstep') setEdgeShape(v);
  }, [treeId]);
  const changeEdgeShape = useCallback(
    (s: IssueEdgeShape) => {
      setEdgeShape(s);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('issue-tree-edge-shape-' + treeId, s);
      }
    },
    [treeId],
  );
  // 描画されたカードの実際の高さ。自動レイアウトで重ならないように使う。
  const [cardHeights, setCardHeights] = useState<ReadonlyMap<string, number>>(new Map());
  // レイアウトの間隔係数（「広げる/狭める」）。既定1.0。
  // 永続化フィールドが無いためセッション内のみ。変更すると computeLayout を再適用する。
  const [spacing, setSpacing] = useState<number>(SPACING_DEFAULT);

  // 取り込みダイアログ
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);

  // 発想法アシスト（分解）ダイアログ
  const [ideateOpen, setIdeateOpen] = useState(false);
  const [ideateParentId, setIdeateParentId] = useState<string | null>(null);

  // 生成AI候補ダイアログ
  const [aiSuggestOpen, setAiSuggestOpen] = useState(false);
  const [aiSuggestParentId, setAiSuggestParentId] = useState<string | null>(null);
  const [aiSuggestKind, setAiSuggestKind] = useState<IssueNodeKind | undefined>();
  const [mergeOpen, setMergeOpen] = useState(false);
  const [linkTasksOpen, setLinkTasksOpen] = useState(false);

  // このツリーに紐づくGAP（あれば帯の「起点の課題」で見せる）
  const [linkedGap, setLinkedGap] = useState<{
    businessArea: string;
    gapDescription: string | null;
  } | null>(null);

  // ノードに紐づくタスク（nodeId -> Task[]）。カードのカウントバッジと右パネルの一覧で使う。
  const [tasksByNode, setTasksByNode] = useState<Record<string, Task[]>>({});
  // まだどのカードにもつながっていないタスク。読み終わるまでは null（「タスクのない打ち手」を出さない）
  const [freeTasks, setFreeTasks] = useState<Task[] | null>(null);
  const [creatingTaskNodeId, setCreatingTaskNodeId] = useState<string | null>(null);
  // タスクを図のカードとしても見せるか（人ごとに覚える）
  const [showTasks, setShowTasks] = useState(true);
  useEffect(() => {
    setShowTasks(window.localStorage.getItem('issue-tree-hide-tasks') !== '1');
  }, []);
  const toggleTasks = () => {
    window.localStorage.setItem('issue-tree-hide-tasks', showTasks ? '1' : '0');
    setShowTasks(!showTasks);
  };

  const [howToOpen, setHowToOpen] = useState(false);

  // 全画面。大きさが変わったら、全体が入るように合わせ直す。
  const { fitView } = useReactFlow();
  const fullScreen = useFullScreen(() => void fitView(FLOW_FIT));

  const getHeaders = useCallback(() => {
    const token = localStorage.getItem('accessToken');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchTree = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/issue-trees/${treeId}`, { headers: getHeaders() });
      if (!res.ok) throw new Error('イシューツリーの取得に失敗しました');
      const data: IssueTree = await res.json();
      setTree(data);
      setName(data.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : '不明なエラーが発生しました');
    } finally {
      setLoading(false);
    }
  }, [treeId, getHeaders]);

  useEffect(() => {
    if (treeId) fetchTree();
  }, [treeId, fetchTree]);

  // このツリーに紐づくGAP（課題）を取得する。
  // プロジェクトの gap-items から issueTreeId 一致を探す（専用APIが無いため）。
  const fetchLinkedGap = useCallback(async () => {
    if (!projectId || !treeId) return;
    try {
      const res = await fetch(`${API_URL}/api/projects/${projectId}/gap-items`, {
        headers: getHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      const arr: Array<{
        issueTreeId: string | null;
        businessArea: string;
        gapDescription: string | null;
      }> = Array.isArray(data) ? data : [];
      const match = arr.find((g) => g.issueTreeId === treeId);
      setLinkedGap(
        match
          ? { businessArea: match.businessArea, gapDescription: match.gapDescription ?? null }
          : null,
      );
    } catch {
      // GAP 取得失敗はツリー編集を妨げない
    }
  }, [projectId, treeId, getHeaders]);

  useEffect(() => {
    fetchLinkedGap();
  }, [fetchLinkedGap]);

  // パターン（旧 type しか無い既存ツリーはフォールバック）。種別連動ボタン・ルート kind に使う。
  const pattern: IssueTreePattern = shownPattern(tree?.pattern ?? patternFromLegacyType(tree?.type));

  // 実ルート: parentId===null の実ノードが「ちょうど1つ」なら、それを木のトップとして扱う
  // （仮想ルートを描画しない）。0個 / 2個以上(レガシー)の時は null=従来の仮想ルートを使う。
  const realRootId = useMemo<string | null>(() => {
    const top = (tree?.nodes ?? []).filter((n) => n.parentId == null);
    return top.length === 1 ? top[0].id : null;
  }, [tree]);

  // ===========================================
  // ノードに紐づくタスク（調査 / 実行）
  // ===========================================

  // プロジェクト全タスクを 1 回取得し issueNodeId でグルーピング（カードのカウントバッジ用）。
  const fetchTasks = useCallback(async () => {
    if (!projectId) return;
    try {
      const data: TasksResponse = await tasksApi.list(projectId);
      const grouped: Record<string, Task[]> = {};
      for (const t of data.tasks) {
        if (!t.issueNodeId) continue;
        (grouped[t.issueNodeId] ??= []).push(t);
      }
      setTasksByNode(grouped);
      setFreeTasks(data.tasks.filter((t) => !t.issueNodeId));
    } catch {
      // タスク取得失敗はツリー編集を妨げない（バッジが出ないだけ）
    }
  }, [projectId]);

  useEffect(() => {
    if (projectId) fetchTasks();
  }, [projectId, fetchTasks]);

  usePageHistory({ refresh: () => Promise.all([fetchTree(), fetchTasks(), fetchLinkedGap()]) });

  // 指定ノードの紐づくタスクのみを再取得（GET tasks?issueNodeId=<nodeId>）。
  const refreshNodeTasks = useCallback(
    async (nodeId: string) => {
      if (!projectId) return;
      try {
        const token = localStorage.getItem('accessToken');
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;
        const res = await fetch(
          `${TASKS_API_URL}/api/projects/${projectId}/tasks?issueNodeId=${encodeURIComponent(nodeId)}`,
          { headers },
        );
        if (!res.ok) return;
        const data: TasksResponse = await res.json();
        setTasksByNode((prev) => ({ ...prev, [nodeId]: data.tasks }));
      } catch {
        // noop
      }
    },
    [projectId],
  );

  // 選択ノードに対する調査/実行タスクを作成（issueNodeId で紐付け、タイトルをラベルから補完）。
  const createTaskForNode = useCallback(
    async (node: BackendNode) => {
      if (!canEdit) return;
      const flavor = KIND_TASK_FLAVOR[node.kind];
      if (!flavor) return;
      setCreatingTaskNodeId(node.id);
      setActionError(null);
      try {
        const label = node.label?.trim() || '（無題）';
        await tasksApi.create(projectId, {
          title: `${flavor.titlePrefix}: ${label}`,
          issueNodeId: node.id,
        });
        await refreshNodeTasks(node.id);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'タスクの作成に失敗しました');
      } finally {
        setCreatingTaskNodeId(null);
      }
    },
    [projectId, refreshNodeTasks, canEdit],
  );

  // ===========================================
  // ミューテーション（安定ID・ノード単位 API）
  // ===========================================

  const addNode = useCallback(
    async (parentId: string | null, kind: IssueNodeKind, label: string) => {
      if (!canEdit) return;
      if (!tree) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes`, {
          method: 'POST',
          headers: getHeaders(),
          body: JSON.stringify({ parentId, label, kind }),
        });
        if (!res.ok) throw new Error('ノードの作成に失敗しました');
        await fetchTree();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'ノードの作成に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [tree, treeId, getHeaders, fetchTree, canEdit],
  );

  // 種別連動の追加（カードの＋ボタン / ルート）。kind と既定ラベルは KIND_CONFIG 駆動。
  const addChild = useCallback(
    (parentId: string | null, kind: IssueNodeKind, label: string) => addNode(parentId, kind, label),
    [addNode],
  );
  // ルート直下に「最初の子」を追加（N ショートカット / ヘッダーボタン用）。
  // パターンに合う主役 kind を使う（ISSUE_POINT/WHY→論点/原因、How→打ち手候補 等）。
  // 実ルートがある時はその実ルートの子として足す（=二重ルートを作らない）。
  // 実ルートが無い（0個 / 2個以上）時は従来どおり parentId=null（仮想ルート直下）に足す。
  const addRootChild = useCallback(() => {
    const rootKind = rootKindForPattern(pattern);
    const buttons = addButtonsFor(rootKind, pattern);
    const first = buttons[0] ?? { childKind: 'POINT' as IssueNodeKind, defaultLabel: '新しい論点' };
    addNode(realRootId, first.childKind, first.defaultLabel);
  }, [addNode, pattern, realRootId]);

  // 発想法アシスト: チェック済み候補を子ノードとして一括追加（既存の add-node API を再利用）
  const addNodesBulk = useCallback(
    async (
      parentId: string | null,
      kind: IssueNodeKind,
      labels: string[],
    ): Promise<boolean> => {
      if (!tree || labels.length === 0) return false;
      setBusy(true);
      setActionError(null);
      try {
        const headers = getHeaders();
        for (const label of labels) {
          const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ parentId, label, kind }),
          });
          if (!res.ok) throw new Error('ノードの作成に失敗しました');
        }
        await fetchTree();
        return true;
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'ノードの作成に失敗しました');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [tree, treeId, getHeaders, fetchTree],
  );

  // 種別が異なる候補をまとめて子ノードとして追加（AI候補の採用・例の挿入で使う）。
  const addNodesMixed = useCallback(
    async (
      parentId: string | null,
      items: { label: string; kind: IssueNodeKind }[],
    ): Promise<boolean> => {
      if (!canEdit) return false;
      if (!tree || items.length === 0) return false;
      setBusy(true);
      setActionError(null);
      try {
        const headers = getHeaders();
        for (const it of items) {
          const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ parentId, label: it.label, kind: it.kind }),
          });
          if (!res.ok) throw new Error('ノードの作成に失敗しました');
        }
        await fetchTree();
        return true;
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'ノードの作成に失敗しました');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [tree, treeId, getHeaders, fetchTree, canEdit],
  );

  const openIdeate = useCallback((parentId: string | null) => {
    setIdeateParentId(parentId);
    setIdeateOpen(true);
  }, []);

  // 例を挿入（spec E）: このパターンの開始例(example.children)を対象ノードの子として一括追加。
  // 子の種別はパターン×対象ノード種別から決める（バックエンドの decideSuggestKind と整合）。
  const insertExample = useCallback(
    (parentId: string | null) => {
      const targetKind =
        parentId === null
          ? undefined
          : (tree?.nodes ?? []).find((n) => n.id === parentId)?.kind;
      // 打ち手の下には、原因の例ではなく打ち手の例を入れる
      const from = targetKind && isActionKind(targetKind) && pattern === 'WHY' ? 'HOW' : pattern;
      const childKind = childKindForPattern(from, targetKind);
      const labels = PATTERN_META[from].example.children;
      void addNodesMixed(
        parentId,
        labels.map((label) => ({ label, kind: childKind })),
      );
    },
    [tree, pattern, addNodesMixed],
  );

  // ===========================================
  // 生成AI候補（spec D）
  // ===========================================

  // チェック済みのAI候補を子ノードとして採用（一括追加）。
  const adoptAiSuggestions = useCallback(
    (parentId: string | null, items: { label: string; kind: IssueNodeKind }[]) =>
      addNodesMixed(parentId, items),
    [addNodesMixed],
  );

  const openAiSuggest = useCallback((parentId: string | null, kind?: IssueNodeKind) => {
    if (parentId === null) return; // 生成AIは対象ノードが必須
    setAiSuggestParentId(parentId);
    setAiSuggestKind(kind);
    setAiSuggestOpen(true);
  }, []);

  // 生成AI候補を取得（POST .../nodes/:nodeId/ai-suggest）。
  // 4xx（鍵未設定など）は keyMissing で返し、ダイアログ側が設定導線に切り替える。
  const fetchAiSuggestions = useCallback(
    async (
      nodeId: string,
      context: string | undefined,
    ): Promise<{
      ok: boolean;
      suggestions: { label: string; kind: IssueNodeKind }[];
      known?: KnownItem[];
      keyMissing: boolean;
      message?: string;
    }> => {
      try {
        const res = await fetch(
          `${API_URL}/api/issue-trees/${treeId}/nodes/${nodeId}/ai-suggest`,
          {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({ ...(context && { context }), ...(aiSuggestKind && { kind: aiSuggestKind }) }),
          },
        );
        if (!res.ok) {
          const keyMissing = res.status === 400;
          let message: string | undefined;
          try {
            const data = await res.json();
            message = data?.error ?? data?.message;
          } catch {
            // noop
          }
          return { ok: false, suggestions: [], keyMissing, message };
        }
        const data = await res.json();
        const suggestions = Array.isArray(data?.suggestions)
          ? data.suggestions.map((s: { label: string; kind: IssueNodeKind }) => ({
              label: s.label,
              kind: s.kind,
            }))
          : [];
        return { ok: true, suggestions, known: data?.known ?? [], keyMissing: false };
      } catch {
        return {
          ok: false,
          suggestions: [],
          keyMissing: false,
          message: '通信エラーが発生しました',
        };
      }
    },
    [treeId, getHeaders, aiSuggestKind],
  );

  // 発想法レンズ文脈つきの AI 子ノード候補取得（POST .../ai-suggest）。
  // ideationMethodName / ideationLenses をボディに追加して投げ、形は fetchAiSuggestions と同じ。
  const fetchAiSuggestionsForIdeation = useCallback(
    async (args: {
      nodeId: string;
      ideationMethodName: string;
      ideationLenses: string[];
      context?: string;
    }): Promise<{
      ok: boolean;
      suggestions: { label: string; kind: IssueNodeKind }[];
      known?: KnownItem[];
      keyMissing: boolean;
      message?: string;
    }> => {
      try {
        const res = await fetch(
          `${API_URL}/api/issue-trees/${treeId}/nodes/${args.nodeId}/ai-suggest`,
          {
            method: 'POST',
            headers: getHeaders(),
            body: JSON.stringify({
              ...(args.context ? { context: args.context } : {}),
              ideationMethodName: args.ideationMethodName,
              ideationLenses: args.ideationLenses,
            }),
          },
        );
        if (!res.ok) {
          const keyMissing = res.status === 400;
          let message: string | undefined;
          try {
            const data = await res.json();
            message = data?.error ?? data?.message;
          } catch {
            // noop
          }
          return { ok: false, suggestions: [], keyMissing, message };
        }
        const data = await res.json();
        const suggestions = Array.isArray(data?.suggestions)
          ? data.suggestions.map((s: { label: string; kind: IssueNodeKind }) => ({
              label: s.label,
              kind: s.kind,
            }))
          : [];
        return { ok: true, suggestions, known: data?.known ?? [], keyMissing: false };
      } catch {
        return {
          ok: false,
          suggestions: [],
          keyMissing: false,
          message: '通信エラーが発生しました',
        };
      }
    },
    [treeId, getHeaders],
  );

  // 同じノードへの保存は、操作した順に1件ずつ送る
  const [runInOrder] = useState(createKeyedQueue);

  const patchNode = useCallback(
    async (nodeId: string, body: Record<string, unknown>) => {
      if (!canEdit) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await runInOrder(nodeId, () =>
          fetch(`${API_URL}/api/issue-trees/${treeId}/nodes/${nodeId}`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify(body),
          }),
        );
        if (!res.ok) throw new Error('ノードの更新に失敗しました');
        await fetchTree();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'ノードの更新に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [treeId, getHeaders, fetchTree, canEdit, runInOrder],
  );

  const setVerification = useCallback(
    async (nodeId: string, verification: Verification) => {
      if (!canEdit) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await runInOrder(nodeId, () =>
          fetch(`${API_URL}/api/issue-trees/${treeId}/nodes/${nodeId}/verification`, {
            method: 'PUT',
            headers: getHeaders(),
            body: JSON.stringify({ verification }),
          }),
        );
        if (!res.ok) throw new Error('検証状態の更新に失敗しました');
        await fetchTree();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : '検証状態の更新に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [treeId, getHeaders, fetchTree, canEdit, runInOrder],
  );

  const deleteNode = useCallback(
    async (nodeId: string) => {
      if (!canEdit) return;
      if (!window.confirm('このノードと配下の子ノードを削除しますか？')) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes/${nodeId}`, {
          method: 'DELETE',
          headers: getHeaders(),
        });
        if (!res.ok && res.status !== 404) throw new Error('ノードの削除に失敗しました');
        setSelectedId((cur) => (cur === nodeId ? null : cur));
        await fetchTree();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'ノードの削除に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [treeId, getHeaders, fetchTree, canEdit],
  );

  // 範囲選択(矩形/Shift+クリック)した複数ノードをまとめて削除する。
  // deleteNode と同じ DELETE /nodes/:id を id ごとに順次叩く。親を消すと子も
  // カスケード削除されるため、選択に含まれる子が後で 404 を返しても成功扱いにする。
  const deleteMultipleNodes = useCallback(
    async (ids: string[]) => {
      if (!canEdit) return;
      if (ids.length === 0) return;
      const message =
        ids.length === 1
          ? 'このノードと配下の子ノードを削除しますか？'
          : `${ids.length}個のノードと配下の子ノードを削除しますか？`;
      if (!window.confirm(message)) return;
      setBusy(true);
      setActionError(null);
      try {
        const headers = getHeaders();
        for (const id of ids) {
          const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes/${id}`, {
            method: 'DELETE',
            headers,
          });
          // 親のカスケード削除で既に消えた子は 404 になり得る → 成功扱い。
          if (!res.ok && res.status !== 404) throw new Error('ノードの削除に失敗しました');
        }
        setSelectedId(null);
        await fetchTree();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'ノードの削除に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [treeId, getHeaders, fetchTree, canEdit],
  );

  // 親リンクを外す（＝子ノードをルート直下へ移す / デタッチ）。
  // 既存の PUT /nodes/:nodeId { parentId: null } を再利用する非破壊操作。
  // ノードや配下のサブツリーは消さない（“削除”ではなく“切り離し”）。
  const detachNode = useCallback(
    async (nodeId: string) => {
      if (!canEdit) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes/${nodeId}`, {
          method: 'PUT',
          headers: getHeaders(),
          body: JSON.stringify({ parentId: null }),
        });
        if (!res.ok) throw new Error('親リンクの解除に失敗しました');
        setSelectedEdgeId(null);
        await fetchTree();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : '親リンクの解除に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [treeId, getHeaders, fetchTree, canEdit],
  );

  const saveName = useCallback(async () => {
    if (!canEdit) return;
    if (!tree) return;
    setEditingName(false);
    const next = name.trim();
    if (!next || next === tree.name) {
      setName(tree.name);
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const res = await fetch(`${API_URL}/api/issue-trees/${treeId}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ name: next }),
      });
      if (!res.ok) throw new Error('ツリー名の更新に失敗しました');
      await fetchTree();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'ツリー名の更新に失敗しました');
    } finally {
      setBusy(false);
    }
  }, [tree, name, treeId, getHeaders, fetchTree, canEdit]);

  // ===========================================
  // markdown 取り込み（全件まとめて保存。失敗したら1件も追加されない）
  // ===========================================

  const handleImport = useCallback(async () => {
    if (!tree) return;
    setImporting(true);
    setImportError(null);
    try {
      const parsed = parseIssueMarkdown(importText);
      const nodes = toImportNodes(parsed.nodes);
      if (nodes.length === 0) {
        throw new Error('取り込める項目がありません。「- 」で始まる行を入力してください');
      }
      // ルートの問いも同時に反映（あれば）
      const rootQuestion =
        parsed.title && parsed.title !== (tree.rootQuestion ?? '') ? parsed.title : undefined;
      const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/import`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ nodes, rootQuestion }),
      });
      if (!res.ok) throw new Error('取込に失敗しました（項目は追加されていません）');

      setImportOpen(false);
      setImportText('');
      await fetchTree();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : '取込に失敗しました');
    } finally {
      setImporting(false);
    }
  }, [tree, treeId, importText, getHeaders, fetchTree]);

  // ===========================================
  // React Flow ノード / エッジ生成
  // ===========================================

  const { rfNodes, rfEdges } = useMemo<{ rfNodes: Node[]; rfEdges: Edge[] }>(() => {
    if (!tree) return { rfNodes: [], rfEdges: [] };

    const backendNodes = tree.nodes ?? [];
    const rootQuestion = tree.rootQuestion ?? '';

    // 実ルートの判定（コンポーネント上位の realRootId memo を共有）。
    // parentId===null の実ノードが「ちょうど1つ」なら、それを木のトップに据え、
    // 仮想ルート(ROOT_ID)ノード/エッジは描画しない（「ルートの問い」と実「課題」の二重表示を解消）。
    // 0個 / 2個以上（レガシー・複数ルート）の時のみ従来の仮想ルートにぶら下げる。
    const useVirtualRoot = realRootId === null;
    const layoutRootId = realRootId ?? ROOT_ID;

    // 親→子の隣接マップ（order でソート）。
    // 実ルート時は実ルートを根に構築（ROOT_ID キーは作らない）。
    // 仮想ルート時はルート直下のノードを ROOT_ID にぶら下げる。
    const childrenMap = new Map<string, string[]>();
    if (useVirtualRoot) childrenMap.set(ROOT_ID, []);
    const sorted = [...backendNodes].sort((a, b) =>
      a.depth !== b.depth ? a.depth - b.depth : a.order - b.order,
    );
    for (const n of sorted) {
      const parentKey = n.parentId ?? (useVirtualRoot ? ROOT_ID : n.id);
      if (!childrenMap.has(parentKey)) childrenMap.set(parentKey, []);
      // 実ルート（parentId=null & 実ルート採用）は自分自身が根なので子リストに足さない。
      if (!(realRootId && n.parentId == null)) childrenMap.get(parentKey)!.push(n.id);
      if (!childrenMap.has(n.id)) childrenMap.set(n.id, []);
    }


    // 発散→収束（spec C）: 配下の RESULT/検証結果(○×△) を各ノードへロールアップ集約。
    // RESULT ノード自身の verification を種に、子の集約を足し上げてバッジを作る。
    const rollupByNode = computeRollups(backendNodes, childrenMap);

    // 打ち手の「採用」連動グレーアウト: 同じ親配下の打ち手系兄弟に ADOPT があれば、
    // ADOPT でない兄弟を淡色にする（淡色対象ノードID集合）。
    const dimmedIds = computeDimmedNodeIds(backendNodes);

    // タスクは、つながっているカードのすぐ右に並べる（木の子として場所を取る）。
    const tasksOf = (nodeId: string) => (showTasks ? tasksByNode[nodeId] ?? [] : []);
    for (const n of backendNodes) {
      const ids = tasksOf(n.id).map((t) => taskCardId(t.id));
      if (ids.length > 0) childrenMap.set(n.id, [...ids, ...(childrenMap.get(n.id) ?? [])]);
    }
    const layout = computeTreeLayout(layoutRootId, childrenMap, cardHeights, spacing);

    const baseData = {
      canEdit,
      pattern,
      rootQuestion,
      onSelect: selectNode,
      onSelectRoot: selectRoot,
      onAddChild: addChild,
      onIdeate: openIdeate,
      onAiSuggest: openAiSuggest,
      onInsertExample: insertExample,
      onDelete: deleteNode,
    };

    const nodes: Node[] = [];
    // 仮想ルートを使う時だけ「ルートの問い」ノードを描画する。
    // 実ルート（parentId=null の実ノードが1つ）の時は実ノード自身がトップなので描画しない。
    if (useVirtualRoot) {
      nodes.push({
        id: ROOT_ID,
        type: 'mind',
        position: layout.get(ROOT_ID) ?? { x: 0, y: 0 },
        data: {
          ...baseData,
          node: null,
          isRoot: true,
          selected: rootSelected,
          taskCount: 0,
          dimmed: false, // ルート（仮想）は採用連動の対象外
          rollup: rollupByNode.get(ROOT_ID) ?? null,
        } as unknown as Record<string, unknown>,
        draggable: false,
      });
    }

    for (const n of backendNodes) {
      // 位置 = 保存済み(metadata.x/y が数値)優先、無ければ自動レイアウトの座標。
      // ドラッグ確定で metadata.x/y を保存するので、再フェッチ後もここで一致し戻らない。
      const computed = layout.get(n.id) ?? { x: 0, y: 0 };
      const savedX = n.metadata?.x;
      const savedY = n.metadata?.y;
      const position =
        typeof savedX === 'number' && typeof savedY === 'number'
          ? { x: savedX, y: savedY }
          : computed;
      nodes.push({
        id: n.id,
        type: 'mind',
        position,
        data: {
          ...baseData,
          node: n,
          isRoot: false,
          selected: selectedId === n.id,
          // カードで見えているときは、件数の札は出さない
          taskCount: showTasks ? 0 : tasksByNode[n.id]?.length ?? 0,
          dimmed: dimmedIds.has(n.id),
          rollup: rollupByNode.get(n.id) ?? null,
        } as unknown as Record<string, unknown>,
        // 実ノードはマウスでドラッグ移動可（仮想ルートは draggable:false のまま）。
        draggable: true,
      });
      for (const task of tasksOf(n.id)) {
        const at = layout.get(taskCardId(task.id)) ?? computed;
        nodes.push({
          id: taskCardId(task.id),
          type: 'task',
          // 手で動かしたカードのタスクは、カードと同じだけずらす
          position: { x: at.x + position.x - computed.x, y: at.y + position.y - computed.y },
          data: { task, href: `/dashboard/projects/${projectId}/tasks/${task.id}` } satisfies TaskCardData as unknown as Record<string, unknown>,
          draggable: false,
          selectable: false,
          focusable: false,
        });
      }
    }

    const edges: Edge[] = backendNodes
      // 実ルートはトップ（親なし・仮想ルートも描画しない）なので親エッジを引かない。
      .filter((n) => !(realRootId !== null && n.id === realRootId))
      .map((n) => {
      const edgeId = `e-${n.parentId ?? ROOT_ID}-${n.id}`;
      // ルート直下のノードは「仮想ルート」にぶら下がるだけで実際の親リンクは無い。
      // よってデタッチ（親外し）はできない（既に親なし）。実ノード→実ノードのみ外せる。
      const detachable = canEdit && n.parentId != null;
      return {
        id: edgeId,
        source: n.parentId ?? ROOT_ID,
        target: n.id,
        type: 'issue',
        selected: edgeId === selectedEdgeId,
        markerEnd: { type: MarkerType.ArrowClosed, color: '#94a3b8', width: 16, height: 16 },
        data: {
          shape: edgeShape,
          detachable,
          childNodeId: n.id,
          onDetach: detachable ? detachNode : undefined,
        } as unknown as Record<string, unknown>,
      };
    });

    for (const n of backendNodes) {
      for (const task of tasksOf(n.id)) {
        edges.push({
          id: `e-${taskCardId(task.id)}`,
          source: n.id,
          target: taskCardId(task.id),
          type: 'issue',
          selectable: false,
          focusable: false,
          data: { shape: edgeShape, detachable: false, childNodeId: '' } as unknown as Record<string, unknown>,
        });
      }
    }

    return { rfNodes: nodes, rfEdges: edges };
  }, [
    tree,
    projectId,
    showTasks,
    pattern,
    realRootId,
    selectedId,
    rootSelected,
    selectNode,
    selectRoot,
    selectedEdgeId,
    edgeShape,
    spacing,
    cardHeights,
    tasksByNode,
    canEdit,
    addChild,
    openIdeate,
    openAiSuggest,
    insertExample,
    deleteNode,
    detachNode,
  ]);

  // 自由配置: 制御モードの React Flow はドラッグで位置を動かすのに onNodesChange が要る。
  // 決定的レイアウト(rfNodes)を初期値にした内部 state を持ち、ドラッグ中の位置変更を反映する。
  // rfNodes が再計算されたら(再フェッチ・選択変更など)正規位置へ同期し直す。
  const [dragNodes, setDragNodes, applyNodesChange] = useNodesState(rfNodes);
  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      applyNodesChange(changes);
      setCardHeights((previous) => {
        const next = new Map(previous);
        for (const change of changes) {
          if (change.type === 'dimensions' && change.dimensions) next.set(change.id, change.dimensions.height);
        }
        const same = next.size === previous.size && Array.from(next).every(([id, h]) => previous.get(id) === h);
        return same ? previous : next;
      });
    },
    [applyNodesChange],
  );
  useEffect(() => {
    setDragNodes(rfNodes);
  }, [rfNodes, setDragNodes]);

  // カードの高さが分かると配置が変わるので、開いた直後に一度だけ全体が入るように合わせ直す。
  const fittedToCards = useRef(false);
  useEffect(() => {
    if (fittedToCards.current || rfNodes.length === 0 || cardHeights.size < rfNodes.length) return;
    const timer = setTimeout(() => {
      fittedToCards.current = true;
      fitView(FLOW_FIT);
    }, 80);
    return () => clearTimeout(timer);
  }, [cardHeights, rfNodes, fitView]);

  // ドラッグ確定で位置を保存。複数選択を一気に動かした場合は **動かした全ノード** を保存する
  // （単一ノードだけ保存されるバグ修正）。実ノードのみ metadata に { ...既存, x, y } を merge。
  const persistNodePositions = useCallback(
    (nodes: Node[]) => {
      const real = tree?.nodes ?? [];
      for (const node of nodes) {
        if (node.id === ROOT_ID) continue;
        const src = real.find((n) => n.id === node.id);
        if (!src) continue;
        patchNode(node.id, {
          metadata: { ...(src.metadata ?? {}), x: node.position.x, y: node.position.y },
        });
      }
    },
    [tree, patchNode],
  );
  // React Flow v12: 第3引数 nodes = 同時にドラッグした全ノード（複数選択時は全部入る）。
  const handleNodeDragStop = useCallback(
    (_evt: unknown, node: Node, nodes?: Node[]) => {
      persistNodePositions(nodes && nodes.length > 0 ? nodes : [node]);
    },
    [persistNodePositions],
  );
  // 矩形選択をまとめてドラッグした場合（選択ドラッグ）も全ノードを保存。
  const handleSelectionDragStop = useCallback(
    (_evt: unknown, nodes: Node[]) => {
      persistNodePositions(nodes ?? []);
    },
    [persistNodePositions],
  );

  // 全実ノードの metadata から x/y を消して保存し、computeLayout レイアウトに戻す（整形の本体）。
  // 次の rfNodes 再計算で metadata.x/y が無いノードは computeLayout 座標を使う(初期値ロジック)。
  // 手動配置が無い場合でも computeLayout は spacing を見て再計算されるので、
  // 「広げる/狭める」(spacing 変更)単体でも再レイアウトされる。
  const resetSavedPositions = useCallback(async () => {
    if (!canEdit) return;
    const nodes = tree?.nodes ?? [];
    const targets = nodes.filter(
      (n) => typeof n.metadata?.x === 'number' || typeof n.metadata?.y === 'number',
    );
    if (targets.length === 0) return;
    setBusy(true);
    setActionError(null);
    try {
      const headers = getHeaders();
      for (const n of targets) {
        const rest = { ...(n.metadata ?? {}) };
        delete rest.x;
        delete rest.y;
        const res = await fetch(`${API_URL}/api/issue-trees/${treeId}/nodes/${n.id}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ metadata: rest }),
        });
        if (!res.ok) throw new Error('整形（位置リセット）に失敗しました');
      }
      await fetchTree();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '整形に失敗しました');
    } finally {
      setBusy(false);
    }
  }, [tree, treeId, getHeaders, fetchTree, canEdit]);

  // 「整形」: 手動配置を破棄して spacing は据え置きのまま自動レイアウトへ戻す。
  const tidyLayout = useCallback(() => {
    void resetSavedPositions();
  }, [resetSavedPositions]);

  // 「広げる / 狭める」: 間隔係数 spacing を増減し、手動配置を消して自動レイアウトを再適用。
  // spacing は SPACING_MIN〜SPACING_MAX にクランプ（重ならない範囲）。
  // computeTreeLayout(spacing) は rfNodes useMemo で再計算され、保存位置が無いノードに反映される。
  const changeSpacing = useCallback(
    (delta: number) => {
      // 更新関数は純粋に保ち、副作用(保存位置クリア)は外で実行（StrictMode 二重起動対策）。
      const next = clampSpacing(spacing + delta);
      if (next === spacing) return;
      setSpacing(next);
      // 手動でドラッグ配置したノードは spacing を無視してしまうので、整形と同様に位置を消す。
      void resetSavedPositions();
    },
    [spacing, resetSavedPositions],
  );
  const widenLayout = useCallback(() => changeSpacing(SPACING_STEP), [changeSpacing]);
  const narrowLayout = useCallback(() => changeSpacing(-SPACING_STEP), [changeSpacing]);

  const selectedNode = useMemo(
    () => (selectedId ? (tree?.nodes ?? []).find((n) => n.id === selectedId) ?? null : null),
    [selectedId, tree],
  );

  // 原因 → 打ち手 → タスク のつながりの抜け
  const gaps = useMemo(
    () =>
      chainGaps(
        tree?.nodes ?? [],
        Object.fromEntries(Object.entries(tasksByNode).map(([id, list]) => [id, list.length])),
      ),
    [tree, tasksByNode],
  );
  const gapActions = freeTasks ? gaps.actions : [];
  /** 打ち手のない原因を、押すたびに順に見せる。 */
  const showNextGap = () => {
    const next = gaps.causes[(gaps.causes.indexOf(selectedId ?? '') + 1) % gaps.causes.length];
    selectNode(next);
    void fitView({ nodes: [{ id: next }], maxZoom: 1, duration: 300 });
  };

  // Delete / Backspace の対象を決める。
  // エッジ選択中は「親リンクを外す」（非破壊・デタッチ）、ノード選択中はノード削除。
  // エッジIDは UUID にハイフンを含むため文字列分割せず、rfEdges.data.childNodeId を引く。
  const deleteSelected = useCallback(() => {
    if (busy) return;
    if (selectedEdgeId) {
      const edge = rfEdges.find((e) => e.id === selectedEdgeId);
      const ed = edge?.data as unknown as IssueEdgeData | undefined;
      if (ed?.detachable && ed.childNodeId) detachNode(ed.childNodeId);
      return;
    }
    // 矩形/Shift+クリックで選択中の(仮想ルートを除く)全ノードを優先して削除。
    const selectedIds = dragNodes
      .filter((n) => n.selected && n.type === 'mind' && n.id !== ROOT_ID)
      .map((n) => n.id);
    if (selectedIds.length > 0) {
      void deleteMultipleNodes(selectedIds);
      return;
    }
    if (selectedId) deleteNode(selectedId);
  }, [busy, selectedEdgeId, rfEdges, dragNodes, selectedId, detachNode, deleteNode, deleteMultipleNodes]);

  // キーボードショートカット
  // Shift+/（?） … 操作方法 / N … 論点を追加 / Delete・Backspace … 選択ノードを削除 /
  // ⌘/Ctrl+S … ブラウザ保存を抑止（編集は自動保存される）
  useKeyboardShortcuts([
    {
      combo: 'shift+/',
      handler: () => setHowToOpen(true),
    },
    {
      combo: 'n',
      handler: () => {
        if (!busy) addRootChild();
      },
    },
    {
      combo: 'delete',
      handler: () => deleteSelected(),
    },
    {
      combo: 'backspace',
      handler: () => deleteSelected(),
    },
    {
      combo: 'mod+s',
      whenTyping: true,
      handler: () => {
        /* 自動保存のため何もしない（ブラウザ保存ダイアログのみ抑止） */
      },
    },
  ]);

  // ===========================================
  // 描画
  // ===========================================

  const listHref = `/dashboard/projects/${projectId}/issue-trees`;

  if (loading || error || !tree) {
    return (
      <CanvasPage title="課題ツリー" backHref={listHref} backLabel="課題ツリー一覧へ戻る">
        <div className="flex h-full items-center justify-center p-6 text-center">
          {loading ? (
            <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
          ) : (
            <p className="text-red-600">{error || 'イシューツリーが見つかりません'}</p>
          )}
        </div>
      </CanvasPage>
    );
  }

  const patternMeta = PATTERN_META[pattern];

  return (
    <CanvasPage
      backHref={listHref}
      backLabel="課題ツリー一覧へ戻る"
      title={
        <>
          <span
            title={patternMeta.sublabel}
            className={`hidden shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium sm:inline ${patternMeta.badge}`}
          >
            {patternMeta.label}
          </span>
          {editingName ? (
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={(e) => {
                // 日本語入力の変換確定の Enter では保存しない
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) saveName();
              }}
              autoFocus
              aria-label="ツリー名"
              className="h-8 w-52 border-gray-300 bg-white text-sm font-bold sm:w-72"
            />
          ) : canEdit ? (
            <button
              type="button"
              onClick={() => setEditingName(true)}
              className="group flex min-w-0 max-w-40 items-center gap-1.5 text-left sm:max-w-md"
              title={`${name || '（無題）'}（クリックで名前を変更）`}
            >
              <span className="truncate">{name || '（無題）'}</span>
              <Pencil className="h-3.5 w-3.5 shrink-0 text-gray-400 group-hover:text-gray-700" aria-hidden="true" />
            </button>
          ) : (
            <span className="max-w-40 truncate sm:max-w-md" title={name}>{name || '（無題）'}</span>
          )}
        </>
      }
      help={`${patternMeta.description} 種別は後から変更でき、混在もできます。`}
      actions={
        <>
          {busy && <Loader2 className="h-4 w-4 animate-spin text-gray-400" aria-label="保存中" />}
          {canEdit && (
            <Button size="sm" onClick={addRootChild} title="ルートの問いの下に追加（N）" className="h-8 bg-blue-600 px-2.5 text-xs hover:bg-blue-700">
              <Plus className="mr-1 h-4 w-4" />
              {addButtonsFor(rootKindForPattern(pattern), pattern)[0]?.label ?? '追加'}
            </Button>
          )}
          <HeaderMenuAction label="再読み込み" icon={RefreshCw} onSelect={() => void fetchTree()} />
          {canEdit && (
            <HeaderMenuAction
              label="テキストから取込"
              icon={FileText}
              order={15}
              onSelect={() => {
                setImportError(null);
                setImportOpen(true);
              }}
            />
          )}
          {canEdit && (
            <HeaderMenuAction label="他のツリーを統合" icon={GitMerge} order={16} onSelect={() => setMergeOpen(true)} />
          )}
          <HowToPanel
            title={`課題ツリーの使い方（${patternMeta.label}）`}
            open={howToOpen}
            onOpenChange={setHowToOpen}
            steps={[
              `このツリーは「${patternMeta.label}」です。${patternMeta.guide}`,
              'カードの「＋」で、その下にカードを追加します。ボタンにない種別は「他」から選択します。',
              '「AIで…」「発想法」は候補から選択して追加、「例を挿入」はこの型の例を一括追加します（AI には設定が必要です）。',
              'カードを押すと右に編集欄が開き、種別・文章・根拠・確度（○×△?）・採用・不採用を設定できます。',
              '原因の下に打ち手、打ち手の下にタスクを紐付け、1本のツリーで管理します。タスクは灰色のカードで、押すと開きます。上の「タスク」で非表示にできます。',
              '上の「打ち手のない原因」を押すと該当カードへ移動し、「タスクのない打ち手」を押すと既存タスクへの紐付けか新規作成ができます。保留・不採用の打ち手は件数に含みません。',
              'カードを別のカードの下へ移動するときは、右の欄の「接続先」で選択します。',
              '原因と打ち手を別々のツリーに分けている場合は、「…」の「他のツリーを統合」で1本にできます。',
              '線を押すと表示される鎖のボタンで、カードを親から切り離せます（カードは削除されません）。',
              'カードはドラッグで移動、空白部分のドラッグで複数選択できます。画面の移動は、2本指のスクロールか右ボタンのドラッグです。',
              '「整形」で自動配置に戻ります。その右で、カードの間隔と線の形を変更できます（間隔を変更すると、移動した位置は自動配置に戻ります）。',
              '「…」の「テキストから取込」で、箇条書きを一括追加できます。',
            ]}
            shortcuts={[
              { keys: 'N', desc: 'ルートの問いの下に追加' },
              { keys: 'Delete / Backspace', desc: '選択したカードを削除 / 選択した線を切り離す' },
              { keys: 'Shift+/（?）', desc: 'この操作方法を開く' },
            ]}
          />
          <ManualButton feature="issue-trees" />
          <ShareLinkDialog
            projectId={projectId}
            kind="ISSUE_TREE"
            targetId={treeId}
            viewerPath="/share/issue-tree"
            canEdit={canEdit}
            buttonSize="sm"
          />
          <ExportImportButton
            label="イシューツリー"
            fileBaseName={`issue-tree-${name || treeId}`}
            size="sm"
            canEdit={canEdit}
            withModeChoice={false}
            importHint="選択した JSON の内容で、この課題ツリーのカードを置き換えます。このツリーから出力した JSON なら、残っているカードは同じものとして更新され、タスクなどの紐付けは維持されます。JSON に無いカードは削除されます。"
            getExport={() => entityJsonIo.exportIssueTree(treeId)}
            onImport={(parsed) =>
              entityJsonIo.importIssueTree(treeId, parsed as EntityBundle)
            }
            onDone={() => void fetchTree()}
          />
        </>
      }
      notice={
        actionError ? (
          <p role="alert" className="shrink-0 border-b border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">
            {actionError}
          </p>
        ) : null
      }
    >
      <div className={`flex flex-col ${fullScreen.on ? FULL_SCREEN_CLASS : 'h-full'}`}>
        <CanvasToolbar inline={fullScreen.on}>
          {canEdit && (
            <ToolButton
              icon={LayoutGrid}
              label="整形"
              showLabel="always"
              onClick={tidyLayout}
              disabled={busy}
              title="移動した位置を破棄し、自動配置に戻します"
            />
          )}
          <ToolButton
            icon={FoldHorizontal}
            label="狭める"
            showLabel="never"
            onClick={narrowLayout}
            disabled={busy || spacing <= SPACING_MIN}
            title="カードの間隔を狭める"
          />
          <span className="text-[11px] tabular-nums text-gray-600" title="カードの間隔">
            {Math.round(spacing * 100)}%
          </span>
          <ToolButton
            icon={UnfoldHorizontal}
            label="広げる"
            showLabel="never"
            onClick={widenLayout}
            disabled={busy || spacing >= SPACING_MAX}
            title="カードの間隔を広げる"
          />
          <ToolSeparator />
          <div role="group" aria-label="線の形" className={SEGMENTED}>
            {([
              { shape: 'smoothstep', label: '折れ線', Icon: Waypoints },
              { shape: 'bezier', label: '曲線', Icon: Spline },
            ] as const).map(({ shape, label, Icon }) => (
              <button
                key={shape}
                type="button"
                aria-label={label}
                aria-pressed={edgeShape === shape}
                title={label}
                onClick={() => changeEdgeShape(shape)}
                className={segmentClass(edgeShape === shape)}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ))}
          </div>
          <ToolSeparator />
          <ToolButton
            icon={ListChecks}
            label="タスク"
            showLabel="always"
            active={showTasks}
            onClick={toggleTasks}
            title={showTasks ? 'タスクのカードを非表示' : 'タスクもカードで表示'}
          />
          {gaps.causes.length > 0 && (
            <button type="button" onClick={showNextGap} title="クリックで該当カードへ順に移動" className={GAP_CHIP}>
              打ち手のない原因 {gaps.causes.length}
            </button>
          )}
          {gapActions.length > 0 &&
            (canEdit ? (
              <button type="button" onClick={() => setLinkTasksOpen(true)} title="既存タスクへの紐付け・新規タスクの作成" className={GAP_CHIP}>
                タスクのない打ち手 {gapActions.length}
              </button>
            ) : (
              <span className={GAP_CHIP}>タスクのない打ち手 {gapActions.length}</span>
            ))}
          {linkedGap && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <ToolButton icon={Target} label="起点の課題" title="このツリーの起点の課題（GAP）を表示" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-80 max-w-[calc(100vw-1rem)] bg-white p-3 text-sm">
                <p className="font-semibold text-gray-900">{linkedGap.businessArea}</p>
                {linkedGap.gapDescription && <p className="mt-1 text-gray-700">{linkedGap.gapDescription}</p>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </CanvasToolbar>

        {/* 図 + 右の編集パネル */}
        <div className="relative flex min-h-0 flex-1">
          <div className="min-w-0 flex-1">
            <ReactFlow
              nodes={dragNodes}
              edges={rfEdges}
              onNodesChange={onNodesChange}
              onNodeDragStop={handleNodeDragStop}
              onSelectionDragStop={handleSelectionDragStop}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onPaneClick={() => selectNode(null)}
              onNodeDragStart={() => setSelectedEdgeId(null)}
              onSelectionStart={() => setSelectedEdgeId(null)}
              onEdgeClick={(_, edge) => setSelectedEdgeId(edge.id)}
              fitView
              fitViewOptions={FLOW_FIT}
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              proOptions={{ hideAttribution: true }}
              nodesDraggable={canEdit}
              nodesConnectable={false}
              elementsSelectable
              // 矩形範囲選択: 空白(ペーン)を左ドラッグすると矩形で複数ノードを選択。
              // パンは中ボタン/右ボタンドラッグに割り当て、左ドラッグの矩形選択と両立させる。
              // ノードの左ドラッグ移動(nodesDraggable)・クリック選択はノード上の操作なので衝突しない。
              // partial=矩形に一部でも重なれば選択。
              selectionOnDrag
              selectionMode={SelectionMode.Partial}
              panOnDrag={[1, 2]}
              // 2本指スクロール = パン（移動）。ズームはピンチ（zoomOnPinch 既定 true）と
              // コントロール（+/-）に限定し、スクロールでのズームは無効化する。
              panOnScroll
              zoomOnScroll={false}
              // 標準の Delete はノードまで巻き込むため無効化し、矢印の切り離しは自前で扱う。
              deleteKeyCode={null}
            >
              <Background color="#e2e8f0" gap={20} />
              <FlowZoomBar fullScreen={fullScreen} />
            </ReactFlow>
          </div>

          {/* 右: 選択ノードの編集パネル */}
          {selectedNode && (
            <NodeEditPanel
              key={selectedNode.id}
              node={selectedNode}
              busy={busy}
              linkedTasks={tasksByNode[selectedNode.id] ?? []}
              creatingTask={creatingTaskNodeId === selectedNode.id}
              onLoadTasks={refreshNodeTasks}
              onCreateTask={createTaskForNode}
              onClose={() => setSelectedId(null)}
              projectId={projectId}
              onPatch={patchNode}
              onSetVerification={setVerification}
              onIdeate={openIdeate}
              onAiSuggest={openAiSuggest}
              onInsertExample={insertExample}
              patternLabel={patternMeta.label}
              exampleCount={patternMeta.example.children.length}
              pattern={pattern}
              parents={movableUnder(selectedNode.id, tree.nodes ?? [])}
              isTop={selectedNode.id === realRootId}
              parentKind={
                selectedNode.parentId
                  ? (tree?.nodes ?? []).find((n) => n.id === selectedNode.parentId)?.kind ?? null
                  : null
              }
              onDelete={deleteNode}
            />
          )}
        </div>
      </div>

      {/* 取り込みダイアログ */}
      <Dialog open={importOpen} onOpenChange={(o) => !importing && setImportOpen(o)}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>テキストから取込</DialogTitle>
            <DialogDescription>
              インデント箇条書き（2スペース＝1階層 / 行頭マーク ○×△? / [採用]等）をノードとして作成します。
              作成時の一括追加用です。以降は GUI で編集してください。
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            spellCheck={false}
            placeholder={`# なぜ解約率が高いのか？\n- [△] オンボーディングが分かりにくい\n  - [○] 初回設定が複雑\n  - [?] サポート導線が不明\n- [採用] チュートリアル改善`}
            className="min-h-64 font-mono text-sm"
          />
          {importError && (
            <div className="flex items-center gap-2 rounded border border-red-200 bg-red-50 p-2 text-sm text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {importError}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)} disabled={importing}>
              キャンセル
            </Button>
            <Button
              onClick={handleImport}
              disabled={importing || !importText.trim()}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {importing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  取込中...
                </>
              ) : (
                '取込'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 発想法アシスト（分解）ダイアログ */}
      <IdeationAssistDialog
        open={ideateOpen}
        onOpenChange={setIdeateOpen}
        projectId={projectId}
        onRestored={fetchTree}
        parentId={ideateParentId}
        parentLabel={
          ideateParentId === null
            ? tree.rootQuestion ?? ''
            : (tree.nodes ?? []).find((n) => n.id === ideateParentId)?.label ?? ''
        }
        treeType={
          isActionKind((tree.nodes ?? []).find((n) => n.id === ideateParentId)?.kind ?? 'ISSUE')
            ? 'SOLUTION'
            : legacyTreeTypeForPattern(pattern)
        }
        onAdd={addNodesBulk}
        treeId={treeId}
        onAiSuggest={fetchAiSuggestionsForIdeation}
        onAdoptAi={adoptAiSuggestions}
        settingsHref="/dashboard/settings"
      />

      {/* 生成AI候補ダイアログ（spec D） */}
      <AiSuggestDialog
        open={aiSuggestOpen}
        onOpenChange={setAiSuggestOpen}
        projectId={projectId}
        onRestored={fetchTree}
        parentId={aiSuggestParentId}
        parentLabel={
          aiSuggestParentId === null
            ? tree.rootQuestion ?? ''
            : (tree.nodes ?? []).find((n) => n.id === aiSuggestParentId)?.label ?? ''
        }
        settingsHref="/dashboard/settings"
        onFetch={fetchAiSuggestions}
        onAdopt={adoptAiSuggestions}
      />

      {mergeOpen && (
        <MergeTreeDialog
          projectId={projectId}
          treeId={treeId}
          onClose={() => setMergeOpen(false)}
          onDone={async () => {
            fittedToCards.current = false; // カードが増えるので、全体が入るように合わせ直す
            await Promise.all([fetchTree(), fetchTasks()]);
          }}
        />
      )}
      {linkTasksOpen && (
        <LinkTasksDialog
          projectId={projectId}
          treeId={treeId}
          nodes={(tree.nodes ?? []).filter((n) => gapActions.includes(n.id))}
          tasks={freeTasks ?? []}
          onClose={() => setLinkTasksOpen(false)}
          onDone={fetchTasks}
        />
      )}
    </CanvasPage>
  );
}

// ===========================================
// 編集パネル（選択ノード）
// ===========================================

function NodeEditPanel({
  node,
  busy,
  linkedTasks,
  creatingTask,
  onLoadTasks,
  onCreateTask,
  onClose,
  projectId,
  onPatch,
  onSetVerification,
  onIdeate,
  onAiSuggest,
  onInsertExample,
  patternLabel,
  exampleCount,
  pattern,
  parents,
  isTop,
  parentKind,
  onDelete,
}: {
  node: BackendNode;
  busy: boolean;
  linkedTasks: Task[];
  creatingTask: boolean;
  onLoadTasks: (nodeId: string) => void;
  onCreateTask: (node: BackendNode) => void;
  onClose: () => void;
  projectId: string;
  onPatch: (nodeId: string, body: Record<string, unknown>) => void;
  onSetVerification: (nodeId: string, verification: Verification) => void;
  onIdeate: (nodeId: string | null) => void;
  onAiSuggest: (nodeId: string | null, kind?: IssueNodeKind) => void;
  onInsertExample: (nodeId: string | null) => void;
  patternLabel: string;
  exampleCount: number;
  /** ツリーのパターン（ルートで選べる種別の算出に使う） */
  pattern: IssueTreePattern;
  /** このカードをつなげられる先 */
  parents: BackendNode[];
  /** いちばん上の問いそのもの（つなぎ先を持たない） */
  isTop: boolean;
  /** 親ノードの種別。親が無いルートは null（rootAllowedKinds を使う） */
  parentKind: IssueNodeKind | null;
  onDelete: (nodeId: string) => void;
}) {
  const { canEdit } = useReadOnly();
  const [label, setLabel] = useState(node.label);
  const [evidence, setEvidence] = useState(node.evidence ?? '');
  const kind: IssueNodeKind = node.kind ?? 'ISSUE';
  const cfg = KIND_CONFIG[kind];
  const flavor = KIND_TASK_FLAVOR[kind];

  // 種別セレクタの選択肢: 親種別で許可された子種別（親が無いルートは rootAllowedKinds）に
  // 現在の自種別を常に加えて絞り込む。取り違え救済として「全種別を表示」トグルで全11種別へ。
  const [showAllKinds, setShowAllKinds] = useState(false);
  const kindOptions = useMemo<IssueNodeKind[]>(() => {
    if (showAllKinds) return KIND_OPTIONS;
    const allowed = parentKind ? allowedChildKinds(parentKind) : rootAllowedKinds(pattern);
    // 自種別は常に表示（既存ノードの再選択・現在地の明示）。許可集合に無ければ先頭へ。
    const set = new Set<IssueNodeKind>(allowed);
    set.add(kind);
    // 元の種別並び（ISSUE_NODE_KINDS）を保ちつつ、許可された種別だけに絞る。
    return KIND_OPTIONS.filter((k) => set.has(k));
  }, [showAllKinds, parentKind, pattern, kind]);

  // METRIC の数値（metadata.value に保持）。
  const initialMetric =
    node.metadata?.value != null ? `${node.metadata.value}` : '';
  const [metricValue, setMetricValue] = useState(initialMetric);

  // パネルを開いた（=ノードを選択した）ら、そのノードの紐づくタスクを取得する。
  useEffect(() => {
    onLoadTasks(node.id);
  }, [node.id, onLoadTasks]);

  const showVerify = cfg.affordance === 'verification';
  const showReco = cfg.affordance === 'recommendation';
  const showMetric = cfg.affordance === 'metric';

  return (
    <aside
      aria-label={canEdit ? 'ノードを編集' : 'ノードの内容'}
      className="absolute inset-y-0 right-0 z-30 flex w-full flex-col border-l border-gray-200 bg-white sm:relative sm:z-auto sm:w-[var(--panel-w,20rem)] sm:shrink-0"
    >
      <PanelResizer />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-gray-900">{canEdit ? 'ノードを編集' : 'ノードの内容'}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="閉じる"
          title="閉じる"
          className="rounded p-1 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {/* 閲覧だけの人には、中身を読めるまま入力を止める */}
      <EditGate dim={false} className="space-y-4">

        {/* 種別（親種別で許可された子種別＋自種別に絞る。トグルで全 kind=取り違え救済） */}
        <div>
          <div className="mb-1 flex items-center gap-1.5">
            <label className="block text-xs font-medium text-gray-500">種別</label>
            <HelpTooltip text="ノードの種別です。選択できる子種別は、親ノードの種別で決まります。種別の誤りは「全種別を表示」で全11種別から修正できます（配置は強制されません）。" />
          </div>
          <div
            className={`mb-1 inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${cfg.chip} border-transparent`}
          >
            {cfg.flowLabel}
          </div>
          {/* 現在種別の説明（各選択肢はホバーで title 表示。ここは現在の種別の説明を常時表示）。 */}
          <p className="mb-1.5 text-[11px] leading-snug text-gray-500">{cfg.description}</p>
          <div className="grid grid-cols-3 gap-1">
            {kindOptions.map((k) => {
              const active = k === kind;
              const Icon = KIND_ICON[k];
              const kc = KIND_CONFIG[k];
              return (
                <button
                  key={k}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (k !== kind) onPatch(node.id, { kind: k });
                  }}
                  title={`${kc.label}: ${kc.description}`}
                  className={`flex items-center justify-center gap-1 rounded border px-1 py-1.5 text-[10px] font-medium transition ${
                    active
                      ? `${kc.chip} border-transparent ring-1 ring-inset ring-gray-300`
                      : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                  }`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  {kc.label}
                </button>
              );
            })}
          </div>
          {/* 取り違え救済: 全種別を表示トグル（既定OFF=親種別で制限） */}
          {canEdit && (
            <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[11px] text-gray-500">
              <input
                type="checkbox"
                checked={showAllKinds}
                onChange={(e) => setShowAllKinds(e.target.checked)}
                className="h-3 w-3"
              />
              全種別を表示（種別の修正用）
            </label>
          )}
        </div>

        {/* ラベル */}
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">ラベル</label>
          <Textarea
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={() => {
              const v = label.trim();
              if (v && v !== node.label) onPatch(node.id, { label: v });
              else setLabel(node.label);
            }}
            rows={2}
            className="resize-none text-sm"
          />
        </div>

        {!isTop && (
          <div>
            <p className="mb-1 text-xs font-medium text-gray-500">接続先</p>
            <PickField
              label="接続先"
              options={parents.map((n) => ({
                value: n.id,
                label: n.label || '（空）',
                sub: KIND_CONFIG[n.kind]?.label,
              }))}
              value={node.parentId ?? ''}
              onChange={(parentId) => onPatch(node.id, { parentId })}
              placeholder="未接続"
              disabled={busy || !canEdit}
            />
          </div>
        )}

        {/* 検証状態（仕掛け: CAUSE/POINT/HYPOTHESIS/VERIFICATION/RESULT。強制しない） */}
        {showVerify && (
          <div>
            <div className="mb-1 flex items-center gap-1.5">
              <label className="block text-xs font-medium text-gray-500">検証状態</label>
              <HelpTooltip text="確度の記録です。○確定＝裏付けあり／×否定／△未確認／?要ヒアリング。検証結果(RESULT)は上位の論点へ集約されます。" />
            </div>
            <div className="grid grid-cols-2 gap-1">
              {VERIFY_OPTIONS.map((v) => {
                const active = v === (node.verification ?? 'NA');
                return (
                  <button
                    key={v}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (v !== node.verification) onSetVerification(node.id, v);
                    }}
                    className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
                      active ? VERIFY_META[v].cls : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    {VERIFY_META[v].label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 推奨（仕掛け: OPTION/COUNTERMEASURE。強制しない） */}
        {showReco && (
          <div>
            <div className="mb-1 flex items-center gap-1.5">
              <label className="block text-xs font-medium text-gray-500">推奨</label>
              <HelpTooltip text="打ち手候補の採否です。採用＝実行する／保留＝判断待ち／不採用＝見送り。効果とコストを踏まえて判断します。" />
            </div>
            <div className="grid grid-cols-2 gap-1">
              {RECO_OPTIONS.map((r) => {
                const active = r === (node.recommendation ?? 'NA');
                return (
                  <button
                    key={r}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (r !== node.recommendation) onPatch(node.id, { recommendation: r });
                    }}
                    className={`rounded border px-2 py-1 text-[11px] font-medium transition ${
                      active ? RECO_META[r].cls : 'border-gray-200 bg-white text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    {RECO_META[r].label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 数値（仕掛け: METRIC。metadata.value に保持） */}
        {showMetric && (
          <div>
            <div className="mb-1 flex items-center gap-1.5">
              <label className="block text-xs font-medium text-gray-500">数値（目標/実績）</label>
              <HelpTooltip text="このKPIの数値です（例: 12%, 1.2億円, 350件）。metadata に保持され、ノード上に表示されます。" />
            </div>
            <Input
              value={metricValue}
              onChange={(e) => setMetricValue(e.target.value)}
              onBlur={() => {
                const v = metricValue.trim();
                if (v !== initialMetric) {
                  const nextMeta = { ...(node.metadata ?? {}), value: v || null };
                  onPatch(node.id, { metadata: nextMeta });
                }
              }}
              placeholder="例: 12% / 1.2億円 / 350件"
              className="text-sm"
            />
          </div>
        )}

        {/* 根拠 */}
        <div>
          <label className="mb-1 block text-xs font-medium text-gray-500">根拠 / メモ</label>
          <Textarea
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            onBlur={() => {
              const v = evidence.trim();
              if (v !== (node.evidence ?? '')) onPatch(node.id, { evidence: v || null });
            }}
            rows={3}
            placeholder="検証根拠・出典など"
            className="resize-none text-sm"
          />
        </div>

        {/* タスク連携（CAUSE=調査 / COUNTERMEASURE=実行） */}
        {flavor && (
          <div className="rounded-lg border border-gray-200 bg-gray-50/60 p-3">
            <div className="mb-2 flex items-center gap-1.5">
              <flavor.icon className="h-3.5 w-3.5 text-gray-500" />
              <span className="text-xs font-semibold text-gray-700">紐付くタスク</span>
              {linkedTasks.length > 0 && (
                <span className="rounded-full bg-gray-200 px-1.5 text-[10px] font-medium text-gray-600">
                  {linkedTasks.length}
                </span>
              )}
              <HelpTooltip
                text={
                  kind === 'CAUSE'
                    ? 'この「なぜ（原因）」を検証する調査タスクを作成・確認します。'
                    : 'この「打ち手（対策）」を実行するタスクを作成・確認します。'
                }
              />
            </div>

            {linkedTasks.length === 0 ? (
              <p className="mb-2 text-[11px] text-gray-400">
                タスクはありません。
              </p>
            ) : (
              <ul className="mb-2 space-y-1.5">
                {linkedTasks.map((t) => {
                  const st = taskStatusLabels[t.status];
                  return (
                    <li key={t.id}>
                      <Link
                        href={`/dashboard/projects/${projectId}/tasks/${t.id}`}
                        className="group flex items-center gap-1.5 rounded border border-gray-200 bg-white px-2 py-1.5 text-[11px] hover:border-blue-300 hover:bg-blue-50/40"
                      >
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium ${st?.color ?? 'border-gray-200 bg-gray-100 text-gray-600'}`}
                        >
                          {st?.label ?? t.status}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-gray-800 group-hover:text-blue-700">
                          {t.title}
                        </span>
                        <span className="shrink-0 tabular-nums text-gray-400">{t.progress}%</span>
                        <ExternalLink className="h-3 w-3 shrink-0 text-gray-300 group-hover:text-blue-500" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}

            {canEdit && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy || creatingTask}
                onClick={() => onCreateTask(node)}
                className={`w-full ${flavor.chip}`}
              >
                {creatingTask ? (
                  <>
                    <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    作成中...
                  </>
                ) : (
                  <>
                    <Plus className="mr-1 h-4 w-4" />
                    {flavor.verb}
                  </>
                )}
              </Button>
            )}
            {linkedTasks.length > 0 && (
              <Link
                href={`/dashboard/projects/${projectId}/tasks?issueNodeId=${node.id}`}
                className="mt-1.5 block text-center text-[11px] text-blue-600 hover:underline"
              >
                タスク一覧で開く
              </Link>
            )}
          </div>
        )}

        {/* 子ノードを増やす（AI候補生成 / 例の挿入 / 発想法）と削除 */}
        {canEdit && (
          <>
            <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50/60 p-3">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-gray-700">子ノードを追加</span>
                <HelpTooltip text="子ノードを追加する3つの方法です。AIで候補生成＝文脈に沿った候補を生成AIが提案／例を挿入＝このパターンの開始例を追加／発想法で分解＝IPLoT発想法のレンズで分解。" />
              </div>
              {aiChoicesFor(kind).map(({ label: text, ask }) => (
                <Button
                  key={text}
                  size="sm"
                  disabled={busy}
                  onClick={() => onAiSuggest(node.id, ask)}
                  className="w-full bg-violet-600 text-white hover:bg-violet-700"
                >
                  <Wand2 className="mr-1 h-4 w-4" />
                  {text}
                </Button>
              ))}
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onInsertExample(node.id)}
                className="w-full border-amber-200 text-amber-700 hover:bg-amber-50"
                title={`「${patternLabel}」の開始例を子ノードに追加（${exampleCount}件）`}
              >
                <ListPlus className="mr-1 h-4 w-4" />
                例を挿入（{exampleCount}件）
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => onIdeate(node.id)}
                className="w-full border-blue-200 text-blue-700 hover:bg-blue-50"
              >
                <Sparkles className="mr-1 h-4 w-4" />
                発想法で分解
              </Button>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onDelete(node.id)}
              className="w-full border-red-200 text-red-600 hover:bg-red-50"
            >
              <Trash2 className="mr-1 h-4 w-4" />
              ノードを削除
            </Button>
          </>
        )}
      </EditGate>
      </div>
    </aside>
  );
}

export default function IssueTreeDetailPage() {
  return (
    <ReactFlowProvider>
      <IssueTreeMindMap />
    </ReactFlowProvider>
  );
}
