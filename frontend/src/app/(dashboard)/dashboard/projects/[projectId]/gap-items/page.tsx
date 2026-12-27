'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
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
import { Plus, Loader2, GitCompareArrows, BarChart3, ClipboardList } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { NameField } from '@/components/ui/name-field';
import { PickField } from '@/components/ui/pick-field';
import { SubProjectPicker } from '@/components/ui/sub-project-picker';
import { subProjectApi, type SubProjectMaster } from '@/lib/masters';
import { flowOptions, nodeOptions } from '@/lib/pick-options';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { useTableSort } from '@/lib/use-table-sort';
import { ManualButton } from '@/components/ui/manual-dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useKeptFilter } from '@/hooks/use-kept-filter';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { putItem } from '@/hooks/use-sheet-save';
import { useTabParam } from '@/hooks/use-tab-param';
import { AnalysisTab } from './_components/analysis-tab';
import { GapSheet, type FlowSummary, type GapItem, type Priority } from './_components/gap-sheet';
import { LedgerTab } from './_components/ledger-tab';
import { useReadOnly } from '@/components/read-only-context';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

// 優先度ソート用の序列（昇順 = HIGH → MEDIUM → LOW）
const priorityRank: Record<Priority, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };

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
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  // タブ（GAP一覧 / 分析 / 課題一覧・対応表）を URL ?tab= で駆動し、
  // 左サイドメニューの子項目（メニューダウン）と双方向に同期する。
  const [tab, setTab] = useTabParam('list');

  const [items, setItems] = useState<GapItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 一覧を読み直した回数。読み直したら、絞り込みと並びを当て直す */
  const [loads, setLoads] = useState(0);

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
  // - mod+s         : 既定の保存挙動を抑止（表は書いたそばから保存されるため）
  // - shift+/（?）   : 操作方法ダイアログを開く
  useKeyboardShortcuts([
    { combo: 'mod+enter', handler: () => { if (canEdit) setIsCreateOpen(true); } },
    { combo: 'n', handler: () => { if (canEdit) setIsCreateOpen(true); } },
    { combo: 'mod+s', handler: () => { /* 自動で保存している。ブラウザの保存画面だけを止める */ }, whenTyping: true },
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
        setLoads((n) => n + 1);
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

  const openCount = items.filter((it) => it.status === 'OPEN').length;
  const resolvedCount = items.filter((it) => it.status === 'RESOLVED').length;
  const outOfScopeCount = items.filter((it) => it.outOfScope).length;

  // スコープフィルタ適用後の表示行（GAP一覧タブのみ。分析・台帳タブは全件のまま）
  const visibleItems = useKeptFilter(
    items,
    (it) => scopeFilter === 'ALL' || it.outOfScope === (scopeFilter === 'OUT'),
    `${scopeFilter}:${loads}`,
  );
  const filtered = priorityFilter !== ALL || statusFilter !== ALL || scopeFilter !== 'ALL';

  // ヘッダークリックソート（表示用の派生値で比較。解除時は手動順＝order 昇順に戻る）。
  // 並び順の名前は、表の列の key と同じ。
  const sortAccessors = useMemo(() => {
    const flowNameById = new Map(flows.map((f) => [f.id, f.name]));
    return {
      subProjectId: (it: GapItem) => subProjects.find((s) => s.id === it.subProjectId)?.name,
      businessArea: (it: GapItem) => it.businessArea,
      asisDescription: (it: GapItem) => it.asisDescription,
      asisFlowId: (it: GapItem) => flowNameById.get(it.asisFlowId ?? ''),
      tobeDescription: (it: GapItem) => it.tobeDescription,
      tobeFlowId: (it: GapItem) => flowNameById.get(it.tobeFlowId ?? ''),
      gapDescription: (it: GapItem) => it.gapDescription,
      priority: (it: GapItem) => priorityRank[it.priority] ?? priorityRank.MEDIUM,
      ownerName: (it: GapItem) => it.ownerName,
      status: (it: GapItem) => it.status,
      scope: (it: GapItem) => Number(it.outOfScope),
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
              '表は Excel と同じように使えます。マスを選んで打つと書き換わり、Enter で下、Tab で右へ進みます。書いたものはすぐ保存されます。',
              'いちばん下の空いている行に「業務・項目」を書くと、GAPが1行増えます。Excel の表をコピーして、まとめて貼り付けることもできます。',
              '領域・フロー・優先度・担当などの選ぶ列は、ダブルクリックするか文字を打つと、探して選ぶ画面が開きます。名前を貼り付けても選べます。',
              '優先度（HIGH/MEDIUM/LOW）と担当を設定し、上部のフィルタで絞り込めます。',
              '解決したら、行の右端のチェックで RESOLVED に。課題ツリーの列の「作成する」でこのGAPを起点にした打ち手の検討（なぜ型/どうやって型）へ展開できます。',
              '今回の取り組み範囲から外すGAPは、「対象」の列を押してスコープ外にします（行がグレーになり、ロードマップのGAP表示から除外されます）。',
            ]}
            shortcuts={[
              { keys: '⌘/Ctrl+Enter', desc: 'GAP追加を開く' },
              { keys: 'n', desc: 'GAP追加を開く' },
              { keys: '⌘/Ctrl+S', desc: '保存（表は書いたそばから保存されます）' },
              { keys: 'F2', desc: '選んでいるマスを直す' },
              { keys: 'Alt/⌘+Enter', desc: 'マスの中で改行する' },
              { keys: '⌘/Ctrl+Z', desc: '元に戻す（貼り付けは1回で戻ります）' },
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
      ) : (
        <>
          {items.length === 0 && !filtered && (
            <p className="text-sm text-gray-600">
              GAP は <span className="font-semibold">TOBE（あるべき姿）</span> から{' '}
              <span className="font-semibold">ASIS（現状）</span> を引いた差分です。この差分＝本当の課題を、1行ずつ書き出しましょう。
            </p>
          )}
          <Card className="bg-white border-gray-200">
            <CardContent className="p-3">
              <GapSheet
                projectId={projectId}
                items={sortedItems}
                flows={flows}
                subProjects={subProjects}
                sort={{ current: sortKey, dir: sortDir, onToggle: toggleSort }}
                orderKey={`${sortKey}:${sortDir}:${scopeFilter}:${loads}`}
                emptyText={filtered ? '絞り込みに当てはまるGAPはありません。' : canEdit ? undefined : 'GAP（課題）はまだありません。'}
                onSaved={(item) => setItems((prev) => putItem(prev, item))}
                onRemoved={(id) => setItems((prev) => prev.filter((it) => it.id !== id))}
                onStatusSettled={() => {
                  if (statusFilter !== ALL) void fetchItems();
                }}
              />
            </CardContent>
          </Card>
        </>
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
