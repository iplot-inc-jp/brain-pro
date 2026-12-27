'use client';

import { ResizableTable } from '@/components/ui/resizable-table';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Ban,
  Plus,
  Loader2,
  GitCompareArrows,
  Trash2,
  Check,
  RotateCcw,
  GitBranch,
  ExternalLink,
  BarChart3,
  ClipboardList,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { NameField } from '@/components/ui/name-field';
import { PickField } from '@/components/ui/pick-field';
import { SubProjectPicker } from '@/components/ui/sub-project-picker';
import { subProjectApi, type SubProjectMaster } from '@/lib/masters';
import { flowOptions, nodeOptions } from '@/lib/pick-options';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { SortableTh } from '@/components/ui/sortable-th';
import { useTableSort } from '@/lib/use-table-sort';
import { ManualButton } from '@/components/ui/manual-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { useTabParam } from '@/hooks/use-tab-param';
import { AnalysisTab } from './_components/analysis-tab';
import { LedgerTab } from './_components/ledger-tab';
import { useReadOnly } from '@/components/read-only-context';
import { createKeyedQueue } from '@/lib/keyed-queue';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

type Priority = 'HIGH' | 'MEDIUM' | 'LOW';
type GapStatus = 'OPEN' | 'RESOLVED';

type GapItem = {
  id: string;
  projectId: string;
  phaseId: string | null;
  businessArea: string;
  asisDescription: string | null;
  tobeDescription: string | null;
  gapDescription: string | null;
  priority: Priority;
  status: GapStatus;
  ownerName: string | null;
  order: number;
  outOfScope: boolean;
  asisFlowId: string | null;
  asisNodeId: string | null;
  tobeFlowId: string | null;
  tobeNodeId: string | null;
  issueTreeId: string | null;
  subProjectId: string | null;
  createdAt: string;
  updatedAt: string;
};

const priorityMeta: Record<Priority, { label: string; badge: string; row: string }> = {
  HIGH: {
    label: 'HIGH',
    badge: 'text-red-700 bg-red-50 border-red-300',
    row: 'border-l-red-500',
  },
  MEDIUM: {
    label: 'MEDIUM',
    badge: 'text-amber-700 bg-amber-50 border-amber-300',
    row: 'border-l-amber-500',
  },
  LOW: {
    label: 'LOW',
    badge: 'text-green-700 bg-green-50 border-green-300',
    row: 'border-l-green-500',
  },
};

const statusMeta: Record<GapStatus, { label: string; badge: string }> = {
  OPEN: { label: 'OPEN', badge: 'text-blue-700 bg-blue-50 border-blue-200' },
  RESOLVED: { label: 'RESOLVED', badge: 'text-emerald-700 bg-emerald-50 border-emerald-200' },
};

// 優先度ソート用の序列（昇順 = HIGH → MEDIUM → LOW）
const priorityRank: Record<Priority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

type EditableField =
  | 'businessArea'
  | 'asisDescription'
  | 'tobeDescription'
  | 'gapDescription'
  | 'ownerName';

type FlowSummary = {
  id: string;
  name: string;
  kind: 'ASIS' | 'TOBE';
  subProjectId?: string | null;
};

type FlowNodeSummary = {
  id: string;
  label: string;
};

const ALL = 'ALL';

// スコープフィルタ（既定「すべて」。スコープ外バッジで判別できるようにする）
type ScopeFilter = 'ALL' | 'IN' | 'OUT';
const SCOPE_FILTERS: { value: ScopeFilter; label: string }[] = [
  { value: 'ALL', label: 'すべて' },
  { value: 'IN', label: '対応対象のみ' },
  { value: 'OUT', label: 'スコープ外のみ' },
];

export default function GapItemsPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  // タブ（GAP一覧 / 分析 / 課題一覧・対応表）を URL ?tab= で駆動し、
  // 左サイドメニューの子項目（メニューダウン）と双方向に同期する。
  const [tab, setTab] = useTabParam('list');

  const [items, setItems] = useState<GapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // 行の保存・削除の失敗（一覧は残したまま上部に表示する）
  const [saveError, setSaveError] = useState<string | null>(null);
  // 同じ行への保存は、操作した順に1件ずつ送る
  const [runInOrder] = useState(createKeyedQueue);

  // 課題ツリー作成中のGAP id
  const [creatingTreeId, setCreatingTreeId] = useState<string | null>(null);

  // フィルタ
  const [priorityFilter, setPriorityFilter] = useKeptState<string>('priorityFilter', ALL);
  const [statusFilter, setStatusFilter] = useKeptState<string>('statusFilter', ALL);
  // スコープフィルタ（クライアント側で絞り込み。既定「すべて」）
  const [scopeFilter, setScopeFilter] = useKeptState<ScopeFilter>('scopeFilter', 'ALL');

  // 作成ダイアログ
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [howToOpen, setHowToOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  // キーボードショートカット
  // - mod+Enter / n : GAP追加ダイアログを開く
  // - mod+s         : 既定の保存挙動を抑止（各セルは blur で自動保存されるため）
  // - shift+/（?）   : 操作方法ダイアログを開く
  useKeyboardShortcuts([
    { combo: 'mod+enter', handler: () => { if (canEdit) setIsCreateOpen(true); } },
    { combo: 'n', handler: () => { if (canEdit) setIsCreateOpen(true); } },
    { combo: 'mod+s', handler: () => { /* blur で自動保存。ブラウザ保存ダイアログを抑止 */ }, whenTyping: true },
    { combo: 'shift+/', handler: () => setHowToOpen(true) },
  ]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newItem, setNewItem] = useState({
    businessArea: '',
    subProjectId: '',
    asisDescription: '',
    tobeDescription: '',
    gapDescription: '',
    priority: 'MEDIUM' as Priority,
    ownerName: '',
    targetFlowId: '' as string,
    asisFlowId: '' as string,
    asisNodeId: '' as string,
    tobeFlowId: '' as string,
    tobeNodeId: '' as string,
  });

  // 業務フロー（対象業務 / ASIS / TOBE 選択用）
  const [flows, setFlows] = useState<FlowSummary[]>([]);
  const [subProjects, setSubProjects] = useState<SubProjectMaster[]>([]);
  useEffect(() => {
    subProjectApi.list(projectId).then(setSubProjects, () => {});
  }, [projectId]);
  // 選択中の ASIS / TOBE フローのノード一覧（フォーム内のノード選択用）
  const [asisNodes, setAsisNodes] = useState<FlowNodeSummary[]>([]);
  const [tobeNodes, setTobeNodes] = useState<FlowNodeSummary[]>([]);

  const getHeaders = useCallback(() => {
    const token = localStorage.getItem('accessToken');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const headers = getHeaders();
      const query = new URLSearchParams();
      if (priorityFilter !== ALL) query.set('priority', priorityFilter);
      if (statusFilter !== ALL) query.set('status', statusFilter);
      const qs = query.toString();
      const res = await fetch(
        `${API_URL}/api/projects/${projectId}/gap-items${qs ? `?${qs}` : ''}`,
        { headers },
      );
      if (res.ok) {
        const data: GapItem[] = await res.json();
        data.sort((a, b) => a.order - b.order);
        setItems(data);
      } else {
        setError('GAP一覧の取得に失敗しました');
      }
    } catch (err) {
      console.error('Failed to fetch gap items:', err);
      setError('エラーが発生しました');
    } finally {
      setLoading(false);
    }
  }, [projectId, priorityFilter, statusFilter, getHeaders]);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // 業務フロー一覧（対象業務 / ASIS / TOBE 選択用）をマウント時に取得
  const fetchFlows = useCallback(async () => {
    try {
      const headers = getHeaders();
      const res = await fetch(
        `${API_URL}/api/business-flows/project/${projectId}/all`,
        { headers },
      );
      if (res.ok) {
        const data: FlowSummary[] = await res.json();
        setFlows(data);
      }
    } catch (err) {
      console.error('Failed to fetch business flows:', err);
    }
  }, [projectId, getHeaders]);

  useEffect(() => {
    fetchFlows();
  }, [fetchFlows]);

  // 指定フローのノード一覧を取得（ASIS/TOBE のノード選択用）
  const fetchNodes = useCallback(
    async (flowId: string): Promise<FlowNodeSummary[]> => {
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowId}`, {
          headers,
        });
        if (!res.ok) return [];
        const data: { nodes?: FlowNodeSummary[] } = await res.json();
        return (data.nodes ?? []).map((n) => ({ id: n.id, label: n.label }));
      } catch (err) {
        console.error('Failed to fetch flow nodes:', err);
        return [];
      }
    },
    [getHeaders],
  );

  // フロー名 → フロー の解決マップ（一覧チップ表示用）
  const flowById = new Map(flows.map((f) => [f.id, f]));
  const asisFlowOptions = flowOptions(flows.filter((f) => f.kind === 'ASIS'));
  const tobeFlowOptions = flowOptions(flows.filter((f) => f.kind === 'TOBE'));

  // 対象業務フロー選択（フロー名を businessArea に入れる）
  const handleTargetFlowChange = (value: string) => {
    const flow = flowById.get(value);
    setNewItem((prev) => ({
      ...prev,
      targetFlowId: value,
      businessArea: flow ? flow.name : prev.businessArea,
      subProjectId: flow?.subProjectId || prev.subProjectId,
    }));
  };

  const handleAsisFlowChange = async (value: string) => {
    setNewItem((prev) => ({ ...prev, asisFlowId: value, asisNodeId: '' }));
    setAsisNodes(value ? await fetchNodes(value) : []);
  };

  const handleTobeFlowChange = async (value: string) => {
    setNewItem((prev) => ({ ...prev, tobeFlowId: value, tobeNodeId: '' }));
    setTobeNodes(value ? await fetchNodes(value) : []);
  };

  // 作成
  const handleCreate = async () => {
    if (!newItem.businessArea.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/projects/${projectId}/gap-items`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          businessArea: newItem.businessArea.trim(),
          subProjectId: newItem.subProjectId || undefined,
          asisDescription: newItem.asisDescription || undefined,
          tobeDescription: newItem.tobeDescription || undefined,
          gapDescription: newItem.gapDescription || undefined,
          priority: newItem.priority,
          ownerName: newItem.ownerName || undefined,
          asisFlowId: newItem.asisFlowId || undefined,
          asisNodeId: newItem.asisNodeId || undefined,
          tobeFlowId: newItem.tobeFlowId || undefined,
          tobeNodeId: newItem.tobeNodeId || undefined,
        }),
      });
      if (res.ok) {
        await fetchItems();
        setIsCreateOpen(false);
        setNewItem({
          businessArea: '',
          subProjectId: '',
          asisDescription: '',
          tobeDescription: '',
          gapDescription: '',
          priority: 'MEDIUM',
          ownerName: '',
          targetFlowId: '',
          asisFlowId: '',
          asisNodeId: '',
          tobeFlowId: '',
          tobeNodeId: '',
        });
        setAsisNodes([]);
        setTobeNodes([]);
      } else {
        const data = await res.json().catch(() => null);
        setCreateError(
          (data && (Array.isArray(data.message) ? data.message.join(' / ') : data.message)) ||
            'GAPの作成に失敗しました',
        );
      }
    } catch (err) {
      setCreateError('エラーが発生しました');
    } finally {
      setCreating(false);
    }
  };

  // 1行の保存（部分更新・解決・再オープン）。失敗したら入力内容を残したまま知らせる
  const saveRow = async (id: string, method: 'PUT' | 'POST', path: string, body?: unknown) => {
    setSaveError(null);
    try {
      const updated = await runInOrder(id, async () => {
        const res = await fetch(`${API_URL}/api/gap-items/${id}${path}`, {
          method,
          headers: getHeaders(),
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        return (await res.json()) as GapItem;
      });
      setItems((prev) => prev.map((it) => (it.id === id ? updated : it)));
      return true;
    } catch (err) {
      console.error('Failed to save gap item:', err);
      setSaveError('保存に失敗しました。通信状態を確認して、もう一度操作してください。');
      return false;
    }
  };

  const patchItem = (id: string, body: Record<string, unknown>) => saveRow(id, 'PUT', '', body);

  // セル inline 編集（blur 時に値が変わっていれば PUT）
  const handleCellBlur = (item: GapItem, field: EditableField, value: string) => {
    const next = value.trim() === '' ? null : value;
    const current = item[field] ?? null;
    if (next === current) return;
    if (field === 'businessArea' && next === null) {
      setSaveError('業務・項目は空にできません。');
      return;
    }
    patchItem(item.id, { [field]: next });
  };

  const handlePriorityChange = (item: GapItem, priority: Priority) => {
    if (item.priority === priority) return;
    patchItem(item.id, { priority });
  };

  // スコープ外トグル（既存のGAP更新経路 PUT /api/gap-items/:id で保存）
  const handleToggleOutOfScope = (item: GapItem) => {
    patchItem(item.id, { outOfScope: !item.outOfScope });
  };

  // 解決 / 再オープン（status: OPEN ⇄ RESOLVED）
  const setStatus = async (item: GapItem, action: 'resolve' | 'reopen') => {
    const saved = await saveRow(item.id, 'POST', `/${action}`);
    if (saved && statusFilter !== ALL) await fetchItems();
  };
  const handleResolve = (item: GapItem) => setStatus(item, 'resolve');
  const handleReopen = (item: GapItem) => setStatus(item, 'reopen');

  const handleDelete = async (id: string) => {
    if (!confirm('このGAP（課題）を削除してもよろしいですか？')) return;
    setSaveError(null);
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/gap-items/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok || res.status === 204) {
        setItems((prev) => prev.filter((it) => it.id !== id));
      } else {
        setSaveError('GAPの削除に失敗しました。');
      }
    } catch (err) {
      console.error('Failed to delete gap item:', err);
      setSaveError('GAPの削除に失敗しました。');
    }
  };

  // GAPを起点に課題ツリー（原因と打ち手）を作成して開く
  const handleCreateIssueTree = async (item: GapItem) => {
    setCreatingTreeId(item.id);
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/projects/${projectId}/issue-trees`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          pattern: 'WHY',
          name: `${item.businessArea} 課題ツリー`,
          rootQuestion: item.gapDescription || undefined,
          gapItemId: item.id,
        }),
      });
      if (res.ok) {
        const tree: { id: string } = await res.json();
        router.push(`/dashboard/projects/${projectId}/issue-trees/${tree.id}`);
      } else {
        alert('課題ツリーの作成に失敗しました');
        setCreatingTreeId(null);
      }
    } catch (err) {
      console.error('Failed to create issue tree:', err);
      alert('エラーが発生しました');
      setCreatingTreeId(null);
    }
  };

  const openCount = items.filter((it) => it.status === 'OPEN').length;
  const resolvedCount = items.filter((it) => it.status === 'RESOLVED').length;
  const outOfScopeCount = items.filter((it) => it.outOfScope).length;

  // スコープフィルタ適用後の表示行（GAP一覧タブのみ。分析・台帳タブは全件のまま）
  const visibleItems = useMemo(
    () =>
      scopeFilter === 'ALL'
        ? items
        : items.filter((it) => (scopeFilter === 'OUT' ? it.outOfScope : !it.outOfScope)),
    [items, scopeFilter],
  );

  // ヘッダークリックソート（表示用の派生値で比較。解除時は手動順＝order 昇順に戻る）。
  // ASIS / TOBE セルはフロー選択 Select のため、選択中のフロー名で比較する。
  const sortAccessors = useMemo(() => {
    const flowNameById = new Map(flows.map((f) => [f.id, f.name]));
    return {
      subProject: (it: GapItem) => subProjects.find((s) => s.id === it.subProjectId)?.name,
      businessArea: (it: GapItem) => it.businessArea,
      asis: (it: GapItem) => (it.asisFlowId ? (flowNameById.get(it.asisFlowId) ?? '') : ''),
      tobe: (it: GapItem) => (it.tobeFlowId ? (flowNameById.get(it.tobeFlowId) ?? '') : ''),
      gap: (it: GapItem) => it.gapDescription,
      priority: (it: GapItem) => priorityRank[it.priority] ?? priorityRank.MEDIUM,
      owner: (it: GapItem) => it.ownerName,
      status: (it: GapItem) => statusMeta[it.status]?.label ?? it.status,
    };
  }, [flows, subProjects]);
  const { sorted: sortedItems, sortKey, sortDir, toggleSort } = useTableSort(
    visibleItems,
    sortAccessors,
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="GAP（課題一覧）"
        description="あるべき姿（TOBE）と現状（ASIS）の差が、解くべき課題です。"
        help="GAP = TOBE（あるべき姿）− ASIS（現状）。理想と現実の差分こそが「本当に解くべき課題」です。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
          <HowToPanel
            open={howToOpen}
            onOpenChange={setHowToOpen}
            steps={[
              '「GAP追加」で、領域と業務・項目ごとに ASIS（現状・数値込み）と TOBE（あるべき姿）を入力します。',
              'その差分＝本当の課題を「GAP」欄に書きます（例: 14分/件のロス）。',
              '表の各セルはその場で編集でき、欄外をクリック（blur）すると自動保存されます。',
              '優先度（HIGH/MEDIUM/LOW）と担当を設定し、上部のフィルタで絞り込めます。',
              '解決したらチェックで RESOLVED に。「課題ツリーを作成」でこのGAPを起点にした打ち手の検討（なぜ型/どうやって型）へ展開できます。',
              '今回の取り組み範囲から外すGAPは、状態列の「対象/スコープ外」バッジをクリックしてスコープ外にします（行がグレーになり、ロードマップのGAP表示から除外されます）。',
            ]}
            shortcuts={[
              { keys: '⌘/Ctrl+Enter', desc: 'GAP追加を開く' },
              { keys: 'n', desc: 'GAP追加を開く' },
              { keys: '⌘/Ctrl+S', desc: '保存（セルは blur で自動保存）' },
              { keys: '?', desc: 'この操作方法を開く' },
            ]}
          />
          <ManualButton feature="gap-items" />
          <FeatureSectionIo
            projectId={projectId}
            sectionKey="gaps"
            label="GAP（課題）"
            canEdit={canEdit}
            onDone={() => void fetchItems()}
          />
          {canEdit && (
            <Button onClick={() => setIsCreateOpen(true)} className="bg-blue-600 hover:bg-blue-700">
              <Plus className="h-4 w-4 mr-2" />
              GAP追加
            </Button>
          )}
          </>
        }
      />

      {/* タブ: GAP一覧（既定） / 分析 / 課題一覧・対応表（URL ?tab= で駆動・サイドメニュー連動） */}
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="bg-gray-100 border border-gray-200">
          <TabsTrigger
            value="list"
            className="data-[state=active]:bg-white data-[state=active]:text-gray-900"
          >
            <GitCompareArrows className="h-4 w-4 mr-1.5" />
            GAP一覧
          </TabsTrigger>
          <TabsTrigger
            value="analysis"
            className="data-[state=active]:bg-white data-[state=active]:text-gray-900"
          >
            <BarChart3 className="h-4 w-4 mr-1.5" />
            分析
          </TabsTrigger>
          <TabsTrigger
            value="ledger"
            className="data-[state=active]:bg-white data-[state=active]:text-gray-900"
          >
            <ClipboardList className="h-4 w-4 mr-1.5" />
            課題一覧 / 対応表
          </TabsTrigger>
        </TabsList>

        <TabsContent value="list" className="space-y-6">
      {saveError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {saveError}
        </div>
      )}
      {/* フィルタ + 集計（閲覧専用でも使える。編集する欄だけを個別に無効にする） */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <Label className="whitespace-nowrap text-xs text-gray-600">優先度</Label>
              <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                <SelectTrigger className="h-8 w-28 bg-white border-gray-300 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-white">
                  <SelectItem value={ALL}>すべて</SelectItem>
                  <SelectItem value="HIGH">HIGH</SelectItem>
                  <SelectItem value="MEDIUM">MEDIUM</SelectItem>
                  <SelectItem value="LOW">LOW</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Label className="whitespace-nowrap text-xs text-gray-600">状態</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-8 w-28 bg-white border-gray-300 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-white">
                  <SelectItem value={ALL}>すべて</SelectItem>
                  <SelectItem value="OPEN">OPEN</SelectItem>
                  <SelectItem value="RESOLVED">RESOLVED</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {/* スコープフィルタ（チップ。既定「すべて」） */}
            <div className="flex items-center gap-2">
              <Label className="whitespace-nowrap text-xs text-gray-600">スコープ</Label>
              <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
                {SCOPE_FILTERS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setScopeFilter(opt.value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      scopeFilter === opt.value
                        ? 'bg-gray-700 text-white'
                        : 'text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="ml-auto flex items-center gap-2 whitespace-nowrap text-xs">
              <span className="text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded">
                OPEN {openCount}
              </span>
              <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                RESOLVED {resolvedCount}
              </span>
              <span className="text-gray-600 bg-gray-100 border border-gray-300 px-2 py-0.5 rounded">
                スコープ外 {outOfScopeCount}
              </span>
            </div>
      </div>

      {/* 本体 */}
      {loading ? (
        <div className="flex items-center justify-center h-[300px]">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : error ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <p className="text-red-600 mb-4">{error}</p>
            <Button variant="outline" onClick={fetchItems}>
              再読み込み
            </Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
              <GitCompareArrows className="h-8 w-8 text-gray-400" />
            </div>
            <p className="text-gray-700 font-medium mb-2">GAP（課題）がありません</p>
            <p className="text-sm text-gray-500 mb-1">
              GAP は <span className="font-semibold">TOBE（あるべき姿）</span> から{' '}
              <span className="font-semibold">ASIS（現状）</span> を引いた差分です。
            </p>
            <p className="text-sm text-gray-500 mb-4">
              この差分＝本当の課題を1行ずつ洗い出していきましょう。
            </p>
            <Button
              onClick={() => setIsCreateOpen(true)}
              disabled={!canEdit}
              className="bg-blue-600 hover:bg-blue-700"
            >
              <Plus className="h-4 w-4 mr-2" />
              最初のGAPを追加
            </Button>
          </CardContent>
        </Card>
      ) : visibleItems.length === 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="py-10 text-center text-sm text-gray-500">
            スコープフィルタ（
            {SCOPE_FILTERS.find((f) => f.value === scopeFilter)?.label}
            ）に一致するGAPがありません。
          </CardContent>
        </Card>
      ) : (
        <Card className="bg-white border-gray-200 overflow-hidden">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <ResizableTable tableId="gap-list" className="w-full min-w-[96rem] border-collapse text-sm">
                <thead>
                  <tr className="bg-gray-50 text-left text-gray-600">
                    <SortableTh
                      label="領域"
                      sortKey="subProject"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium w-[130px] border-b border-gray-200"
                    />
                    <SortableTh
                      label="業務・項目"
                      sortKey="businessArea"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium w-[200px] border-b border-gray-200"
                    />
                    <SortableTh
                      label="ASIS（現状・数値込み）"
                      sortKey="asis"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium border-b border-gray-200"
                    >
                      <HelpTooltip text="ASIS＝現状。今どうなっているかを、できるだけ数値（件数・時間・コスト等）込みで事実ベースに記述します。" />
                    </SortableTh>
                    <SortableTh
                      label="TOBE（あるべき姿）"
                      sortKey="tobe"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium border-b border-gray-200"
                    >
                      <HelpTooltip text="TOBE＝あるべき姿。施策後に実現したい理想の状態を、これも数値目標込みで記述します。" />
                    </SortableTh>
                    <SortableTh
                      label="GAP（差分＝本当の課題）"
                      sortKey="gap"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium border-b border-gray-200 bg-amber-50/50"
                    >
                      <HelpTooltip text="GAP＝TOBE − ASIS。理想と現状の差分が、実際に解決すべき本当の課題です。この行を起点に打ち手を検討します。" />
                    </SortableTh>
                    <SortableTh
                      label="優先度"
                      sortKey="priority"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium w-[120px] border-b border-gray-200"
                    />
                    <SortableTh
                      label="担当"
                      sortKey="owner"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium w-[120px] border-b border-gray-200"
                    />
                    <SortableTh
                      label="状態"
                      sortKey="status"
                      current={sortKey}
                      dir={sortDir}
                      onToggle={toggleSort}
                      className="font-medium w-[110px] border-b border-gray-200"
                    />
                    <th className="px-3 py-2 font-medium w-[160px] border-b border-gray-200">
                      <span className="inline-flex items-center gap-1">
                        課題ツリー
                        <HelpTooltip text="このGAPを起点に、「なぜ起きるのか（なぜ型）」と「どう解決するか（打ち手/どうやって型）」をツリー状に分解して検討する画面へ展開できます。" />
                      </span>
                    </th>
                    <th className="px-3 py-2 font-medium w-[90px] border-b border-gray-200 text-center">
                      操作
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sortedItems.map((item) => {
                    const pm = priorityMeta[item.priority] ?? priorityMeta.MEDIUM;
                    const sm = statusMeta[item.status] ?? statusMeta.OPEN;
                    const resolved = item.status === 'RESOLVED';
                    const outOfScope = item.outOfScope;
                    return (
                      <tr
                        key={item.id}
                        className={`border-b border-gray-100 border-l-4 ${
                          outOfScope ? 'border-l-gray-300' : pm.row
                        } align-top ${
                          outOfScope
                            ? 'bg-gray-50/80 opacity-60 hover:opacity-90'
                            : resolved
                              ? 'bg-emerald-50/30'
                              : 'hover:bg-gray-50/60'
                        }`}
                      >
                        {/* 領域 */}
                        <td className="px-3 py-2 align-top">
                          <SubProjectPicker
                            subProjects={subProjects}
                            value={item.subProjectId ?? ''}
                            onChange={(v) => void patchItem(item.id, { subProjectId: v || null })}
                            placeholder="領域を選択"
                            disabled={!canEdit}
                          />
                        </td>
                        {/* 業務・項目 */}
                        <td className="px-3 py-2 align-top">
                          <textarea
                            defaultValue={item.businessArea}
                            disabled={!canEdit}
                            onBlur={(e) =>
                              handleCellBlur(item, 'businessArea', e.target.value)
                            }
                            rows={2}
                            className="w-full resize-none bg-transparent text-gray-900 font-medium outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 rounded px-1 py-0.5"
                          />
                          {/* ASIS / TOBE フロー名チップ（クリックでフロー編集へ） */}
                          {(item.asisFlowId || item.tobeFlowId) && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {item.asisFlowId && (
                                <Link
                                  href={`/dashboard/projects/${projectId}/flows/${item.asisFlowId}`}
                                  className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100 transition-colors"
                                  title="ASISフローを開く"
                                >
                                  ASIS:{' '}
                                  {flowById.get(item.asisFlowId)?.name ?? 'フロー'}
                                </Link>
                              )}
                              {item.tobeFlowId && (
                                <Link
                                  href={`/dashboard/projects/${projectId}/flows/${item.tobeFlowId}`}
                                  className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
                                  title="TOBEフローを開く"
                                >
                                  TOBE:{' '}
                                  {flowById.get(item.tobeFlowId)?.name ?? 'フロー'}
                                </Link>
                              )}
                            </div>
                          )}
                        </td>
                        {/* ASIS: 現状の説明 + 既存ASISフローから選択 */}
                        <td className="min-w-[180px] space-y-1 px-3 py-2 align-top">
                          <textarea
                            defaultValue={item.asisDescription ?? ''}
                            placeholder="現状（数値込み）"
                            aria-label="ASIS（現状）"
                            disabled={!canEdit}
                            onBlur={(e) =>
                              handleCellBlur(item, 'asisDescription', e.target.value)
                            }
                            rows={2}
                            className="w-full resize-y bg-transparent text-gray-900 outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 rounded px-1 py-0.5 placeholder:text-gray-400"
                          />
                          <PickField
                            label="ASISフロー"
                            options={asisFlowOptions}
                            value={item.asisFlowId ?? ''}
                            onChange={(id) => patchItem(item.id, { asisFlowId: id || null })}
                            emptyLabel="（未設定）"
                            disabled={!canEdit}
                            className="text-xs"
                          />
                        </td>
                        {/* TOBE: あるべき姿の説明 + 既存TOBEフローから選択 */}
                        <td className="min-w-[180px] space-y-1 px-3 py-2 align-top">
                          <textarea
                            defaultValue={item.tobeDescription ?? ''}
                            placeholder="あるべき姿"
                            aria-label="TOBE（あるべき姿）"
                            disabled={!canEdit}
                            onBlur={(e) =>
                              handleCellBlur(item, 'tobeDescription', e.target.value)
                            }
                            rows={2}
                            className="w-full resize-y bg-transparent text-gray-900 outline-none focus:bg-white focus:ring-1 focus:ring-blue-300 rounded px-1 py-0.5 placeholder:text-gray-400"
                          />
                          <PickField
                            label="TOBEフロー"
                            options={tobeFlowOptions}
                            value={item.tobeFlowId ?? ''}
                            onChange={(id) => patchItem(item.id, { tobeFlowId: id || null })}
                            emptyLabel="（未設定）"
                            disabled={!canEdit}
                            className="text-xs"
                          />
                        </td>
                        {/* GAP（差分＝本当の課題） */}
                        <td className="min-w-[200px] px-3 py-2 align-top bg-amber-50/40">
                          <textarea
                            defaultValue={item.gapDescription ?? ''}
                            disabled={!canEdit}
                            rows={4}
                            placeholder="差分＝本当の課題（TOBE − ASIS）"
                            onBlur={(e) =>
                              handleCellBlur(item, 'gapDescription', e.target.value)
                            }
                            className="w-full resize-y bg-transparent text-gray-900 outline-none focus:bg-white focus:ring-1 focus:ring-amber-400 rounded px-1 py-1 placeholder:text-gray-400"
                          />
                        </td>
                        {/* 優先度 */}
                        <td className="px-3 py-2 align-top">
                          <Select
                            value={item.priority}
                            disabled={!canEdit}
                            onValueChange={(v) =>
                              handlePriorityChange(item, v as Priority)
                            }
                          >
                            <SelectTrigger
                              className={`h-8 border ${pm.badge} font-semibold text-xs`}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="bg-white">
                              <SelectItem value="HIGH">HIGH</SelectItem>
                              <SelectItem value="MEDIUM">MEDIUM</SelectItem>
                              <SelectItem value="LOW">LOW</SelectItem>
                            </SelectContent>
                          </Select>
                        </td>
                        {/* 担当 */}
                        <td className="min-w-[130px] px-3 py-2 align-top">
                          <NameField
                            projectId={projectId}
                            from="person"
                            label="担当"
                            value={item.ownerName}
                            onChange={(v) => handleCellBlur(item, 'ownerName', v)}
                            disabled={!canEdit}
                            className="border-transparent bg-transparent hover:border-gray-200"
                          />
                        </td>
                        {/* 状態 + スコープ外トグルバッジ */}
                        <td className="px-3 py-2 align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-block text-xs px-2 py-0.5 rounded border ${sm.badge}`}
                            >
                              {sm.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleOutOfScope(item)}
                              disabled={!canEdit}
                              title={
                                outOfScope
                                  ? 'スコープ外（クリックで対応対象に戻す）'
                                  : '対応対象（クリックでスコープ外にする）'
                              }
                              className={`inline-flex items-center gap-1 whitespace-nowrap rounded border px-2 py-0.5 text-xs transition-colors ${
                                outOfScope
                                  ? 'border-gray-400 bg-gray-200 text-gray-700 hover:bg-gray-300'
                                  : 'border-gray-200 bg-white text-gray-400 hover:border-gray-300 hover:text-gray-600'
                              }`}
                            >
                              <Ban className="h-3 w-3" />
                              {outOfScope ? 'スコープ外' : '対象'}
                            </button>
                          </div>
                        </td>
                        {/* 課題ツリー */}
                        <td className="px-3 py-2 align-top">
                          {item.issueTreeId ? (
                            <Link
                              href={`/dashboard/projects/${projectId}/issue-trees/${item.issueTreeId}`}
                              className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs px-2 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-colors"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              ツリーを開く
                            </Link>
                          ) : (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs border-blue-300 text-blue-700 hover:bg-blue-50"
                              onClick={() => handleCreateIssueTree(item)}
                              disabled={!canEdit || creatingTreeId === item.id}
                            >
                              {creatingTreeId === item.id ? (
                                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                              ) : (
                                <GitBranch className="h-3.5 w-3.5 mr-1.5" />
                              )}
                              課題ツリーを作成
                            </Button>
                          )}
                        </td>
                        {/* 操作 */}
                        <td className="px-3 py-2 align-top">
                          <div className="flex items-center justify-center gap-1">
                            {resolved ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-amber-600 hover:text-amber-700 hover:bg-amber-50"
                                onClick={() => handleReopen(item)}
                                disabled={!canEdit}
                                title="再オープン（OPENに戻す）"
                              >
                                <RotateCcw className="h-4 w-4" />
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-8 w-8 p-0 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50"
                                onClick={() => handleResolve(item)}
                                disabled={!canEdit}
                                title="解決済みにする"
                              >
                                <Check className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-red-500 hover:text-red-600 hover:bg-red-50"
                              onClick={() => handleDelete(item.id)}
                              disabled={!canEdit}
                              title="削除"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </ResizableTable>
            </div>
          </CardContent>
        </Card>
      )}
        </TabsContent>

        {/* 分析タブ: bunseki 公式を実装したミニツール群 */}
        <TabsContent value="analysis">
          <AnalysisTab projectId={projectId} />
        </TabsContent>

        {/* 課題一覧 / 対応表タブ: 既存GAP itemsの台帳＋完備チェック＋優先度スコア＋TOBE3段階 */}
        <TabsContent value="ledger">
          <LedgerTab projectId={projectId} items={items} loading={loading} />
        </TabsContent>
      </Tabs>

      {/* 作成ダイアログ */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle className="text-gray-900 flex items-center gap-2">
              <GitCompareArrows className="h-5 w-5 text-blue-600" />
              GAPを追加
            </DialogTitle>
            <DialogDescription className="text-gray-500">
              業務・項目ごとに ASIS（現状）と TOBE（あるべき姿）を書き、その差分＝本当の課題を整理します。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label className="text-gray-700">対象業務（業務フローから選択）</Label>
              <PickField
                label="対象業務"
                options={flowOptions(flows)}
                value={newItem.targetFlowId}
                onChange={handleTargetFlowChange}
                emptyLabel="選択しない（自由入力）"
              />
              <p className="text-xs text-gray-400">
                フローを選ぶと、領域と業務・項目が入ります。
              </p>
            </div>

            <div className="space-y-2">
              <Label className="text-gray-700">領域（任意）</Label>
              <SubProjectPicker
                subProjects={subProjects}
                value={newItem.subProjectId}
                onChange={(subProjectId) => setNewItem({ ...newItem, subProjectId })}
                placeholder="領域を選択"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-gray-700">
                業務・項目 <span className="text-red-500">*</span>
              </Label>
              <Input
                placeholder="例: 受発注業務"
                value={newItem.businessArea}
                onChange={(e) =>
                  setNewItem({ ...newItem, businessArea: e.target.value })
                }
                className="bg-white border-gray-300"
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-gray-700">ASISフロー（任意）</Label>
                <PickField
                  label="ASISフロー"
                  options={asisFlowOptions}
                  value={newItem.asisFlowId}
                  onChange={handleAsisFlowChange}
                  emptyLabel="指定なし"
                />
                {newItem.asisFlowId && (
                  <PickField
                    label="ASISフローのノード"
                    options={nodeOptions(asisNodes)}
                    value={newItem.asisNodeId}
                    onChange={(asisNodeId) => setNewItem((prev) => ({ ...prev, asisNodeId }))}
                    emptyLabel="指定なし"
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label className="text-gray-700">TOBEフロー（任意）</Label>
                <PickField
                  label="TOBEフロー"
                  options={tobeFlowOptions}
                  value={newItem.tobeFlowId}
                  onChange={handleTobeFlowChange}
                  emptyLabel="指定なし"
                />
                {newItem.tobeFlowId && (
                  <PickField
                    label="TOBEフローのノード"
                    options={nodeOptions(tobeNodes)}
                    value={newItem.tobeNodeId}
                    onChange={(tobeNodeId) => setNewItem((prev) => ({ ...prev, tobeNodeId }))}
                    emptyLabel="指定なし"
                  />
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-gray-700">ASIS（現状・数値込み）</Label>
                <Textarea
                  placeholder="例: 紙の注文書をFAX受信。1件あたり15分かかる。"
                  value={newItem.asisDescription}
                  onChange={(e) =>
                    setNewItem({ ...newItem, asisDescription: e.target.value })
                  }
                  className="bg-white border-gray-300 min-h-[90px]"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-gray-700">TOBE（あるべき姿）</Label>
                <Textarea
                  placeholder="例: Webフォームで自動受注。1件あたり1分。"
                  value={newItem.tobeDescription}
                  onChange={(e) =>
                    setNewItem({ ...newItem, tobeDescription: e.target.value })
                  }
                  className="bg-white border-gray-300 min-h-[90px]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-gray-700">GAP（差分＝本当の課題）</Label>
              <Textarea
                placeholder="例: 手入力による転記ミスと処理遅延（14分/件のロス）が発生している。"
                value={newItem.gapDescription}
                onChange={(e) =>
                  setNewItem({ ...newItem, gapDescription: e.target.value })
                }
                className="bg-white border-gray-300 min-h-[80px]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="text-gray-700">優先度</Label>
                <Select
                  value={newItem.priority}
                  onValueChange={(v) =>
                    setNewItem({ ...newItem, priority: v as Priority })
                  }
                >
                  <SelectTrigger className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    <SelectItem value="HIGH">HIGH</SelectItem>
                    <SelectItem value="MEDIUM">MEDIUM</SelectItem>
                    <SelectItem value="LOW">LOW</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-gray-700">担当</Label>
                <NameField projectId={projectId} from="person" label="担当" value={newItem.ownerName} onChange={(ownerName) => setNewItem({ ...newItem, ownerName })} />
              </div>
            </div>

            {createError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                {createError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
              キャンセル
            </Button>
            <Button
              onClick={handleCreate}
              disabled={!newItem.businessArea.trim() || creating}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {creating ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  追加中...
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4 mr-2" />
                  追加
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
