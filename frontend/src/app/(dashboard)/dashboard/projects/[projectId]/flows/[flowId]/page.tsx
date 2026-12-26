'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTabParam } from '@/hooks/use-tab-param';
import { FlowAttachmentsGallery } from '@/components/diagram/FlowAttachmentsGallery';
import { ShareLinkDialog } from '@/components/share/ShareLinkDialog';
import { AiModelSelect } from '@/components/prompts/ai-model-select';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  ArrowLeft,
  FileCode,
  Loader2,
  Eye,
  Users,
  UserCheck,
  Wand2,
  Image as ImageIcon,
  AlertCircle,
  ClipboardList,
  Grid3x3,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Save,
  Check,
  Search,
  X,
} from 'lucide-react';
import { SwimlaneCanvas, type LanePositionFor, type NodeLinksResult, type NodeImageRef } from '@/components/flow-editor/SwimlaneCanvas';
import { RoleOrderDialog } from '@/components/flow-editor/RoleOrderDialog';
import { nodeAttachmentApi } from '@/lib/node-attachments';
import { CruoaMatrix } from '@/components/flow-editor/CruoaMatrix';
import { DfdCanvas } from '@/components/dfd/DfdCanvas';
import { informationTypeApi, type InformationType, type InformationCategory } from '@/lib/dfd';
import { systemApi, type SystemMaster } from '@/lib/masters';
import {
  type RoleType,
  type ApiEndpointItem,
  listApiEndpoints,
  updateEdgeApiLinks,
} from '@/lib/api';
import type {
  FlowAnnotation,
  FlowData,
  FlowDataNode,
  FlowDataEdge,
  FlowLinkDirection,
  FlowSummary,
  Role,
} from '@/components/flow-editor/flow-types';
import { applyEdgePatch } from '@/components/flow-editor/flow-types';
import { computeFlowLayout } from '@/components/flow-editor/flow-layout';
import {
  loadHiddenRoleIds,
  saveHiddenRoleIds,
  visibleRolesOf,
} from '@/components/flow-editor/hidden-roles';
import { unusedRoleIds, usedRoleIds } from '@/components/flow-editor/flow-lane-visibility';
import {
  edgesToAutoHandles,
  layoutToPositionPatches,
  planInsertOrder,
} from '@/components/flow-editor/flow-edit-helpers';
import { useToast } from '@/components/ui/use-toast';
import {
  deriveDefinitionFromFlow,
  hasDerivableContent,
} from '@/lib/derive-flow-definition';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { CanvasPage, SEGMENTED, segmentClass } from '@/components/ui/canvas-page';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { Input } from '@/components/ui/input';
import { PickField } from '@/components/ui/pick-field';
import { roleOptions, textOptions } from '@/lib/pick-options';
import { InformationTypePicker } from '@/components/masters/InformationTypePicker';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { useFlowUndoRedo } from '@/hooks/use-flow-undo-redo';
import { useNotifyingRequest } from '@/hooks/use-notifying-request';
import { type ImageUndoApi } from '@/hooks/use-image-op-log';
import {
  EMPTY_DEFINITION,
  type FlowDefinition,
} from '@/lib/flow-definition';
import { responseMessage } from '@/lib/response-message';
import { useFlowDefinitionDraft } from './_lib/use-flow-definition-draft';
import mermaid from 'mermaid';
import { useReadOnly } from '@/components/read-only-context';
import { EditGate } from '@/components/edit-gate';
import { ExportImportButton } from '@/components/io/ExportImportButton';
import { entityJsonIo, type EntityBundle } from '@/lib/io';
import { setFlowStakeholders } from '@/lib/business-list';
import { listStakeholders, type Stakeholder } from '@/lib/stakeholders';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

// 画面を巻き戻していない失敗（作成など）の説明文。
const RETRY = 'もう一度お試しください。';

// Mermaid初期化
if (typeof window !== 'undefined') {
  mermaid.initialize({
    startOnLoad: false,
    theme: 'default',
    securityLevel: 'loose',
  });
}

type FlowTab = 'flow' | 'definition' | 'cruoa';

// タブの正準キー順。?tab= の値検証と、サイドメニューのフロー子タブ生成の両方で参照する。
const FLOW_TAB_KEYS = ['flow', 'definition', 'cruoa'] as const;

// Mermaidから生成ダイアログの「サンプルを表示」用テンプレート。
// ロールを subgraph で表現する（parseMermaidToFlow の解析ルール: subgraph タイトル＝レーン）。
// エクスポート（exportMermaid）の往復でも破綻しない flowchart TD 記法。
const MERMAID_SAMPLE = `flowchart TD
  subgraph 営業
    A[受注受付] --> B[与信確認]
  end
  subgraph 物流
    C[出荷指示] --> D[配送手配]
  end
  B --> C`;

// シーケンス図（プロトコル図）サンプル。スイムレーンに最も自然に対応する記法。
// participant＝レーン（ロール）、各メッセージ＝送信側レーンのノード、出現順＝フロー順。
const MERMAID_SEQUENCE_SAMPLE = `sequenceDiagram
  participant 顧客
  participant 営業
  participant 物流
  顧客->>営業: 注文を送る
  営業->>営業: 与信確認
  営業->>物流: 出荷を依頼
  物流->>物流: 配送手配
  物流-->>顧客: 配送完了を通知`;

// ===========================================
// 個別定義タブ：このフロー1本分の業務定義を編集する
// （目的/担当/関係者/INPUT/INPUT詳細/トリガー/番号付きDO手順/OUTPUT/次工程/例外処理/頻度/システム/暗黙知メモ）
// ===========================================

// 単一行テキスト項目（input で編集）
// INPUT/OUTPUT は情報種別マスタからの選択式、次工程はロール選択式に置き換えるため、
// この汎用リストからは外し、パネル内で個別レンダリングする。
const DEF_INPUT_FIELDS: { key: keyof FlowDefinition; label: string; placeholder?: string }[] = [
  { key: 'purpose', label: '目的（なぜ必要か）' },
  { key: 'owner', label: '担当（主担当）' },
  { key: 'trigger', label: 'トリガー（いつ始まるか）' },
  { key: 'frequency', label: '頻度' },
  { key: 'system', label: '使用システム' },
];

// 担当者ピッカー（portal + fixed）のサイズと、ビューポートからはみ出さないようクランプする補助。
const ASSIGNEE_POPOVER_W = 240; // w-60
const ASSIGNEE_POPOVER_H = 224; // max-h-56
function clampAssigneePopover(rect: DOMRect): { top: number; left: number } {
  const M = 8;
  const left = Math.max(M, Math.min(rect.left, window.innerWidth - ASSIGNEE_POPOVER_W - M));
  const top =
    rect.bottom + 4 + ASSIGNEE_POPOVER_H > window.innerHeight
      ? Math.max(M, rect.top - ASSIGNEE_POPOVER_H - 4)
      : rect.bottom + 4;
  return { top, left };
}

// 複数行テキスト項目（textarea で編集）
const DEF_TEXTAREA_FIELDS: { key: keyof FlowDefinition; label: string; placeholder?: string }[] = [
  { key: 'stakeholders', label: '関係者' },
  { key: 'inputDetail', label: 'INPUT詳細（セル範囲・項目など）' },
  { key: 'exceptionHandling', label: '例外処理（イレギュラー時の対応）' },
  { key: 'tacitNotes', label: '暗黙知メモ（口頭ルール・勘どころ）' },
];

function FlowDefinitionPanel({
  flowId,
  projectId,
  roles,
  nodes,
  edges,
  informationTypes,
  onCreatedInformationType,
  onCreateRole,
  canEdit,
}: {
  flowId: string;
  projectId: string;
  /** ロール一覧（次工程＝渡し先ロールの選択肢）。取得失敗時は空配列でも動く。 */
  roles: Role[];
  /** フロー図のノード（手順・トリガー・担当・IO の自動導出元）。 */
  nodes: FlowDataNode[];
  /** フロー図のエッジ（将来の経路解析用。現状は導出に未使用）。 */
  edges: FlowDataEdge[];
  /** 情報種別マスタ（INPUT/OUTPUT の選択肢）。取得失敗時は空配列でも動く。 */
  informationTypes: InformationType[];
  /** その場で情報種別を新規作成したとき、親の一覧へ反映する。 */
  onCreatedInformationType: (created: InformationType) => void;
  /** 次工程ロールを新規作成する（POST /api/roles）。作成したロール名を返す。 */
  onCreateRole: (name: string) => Promise<string | null>;
  canEdit: boolean;
}) {
  const { toast } = useToast();

  // フロー図から導出した業務記述書フィールド。
  // ノード/ロール/情報リンクが変わるたび再計算され、「取り込む」で業務定義へ反映できる。
  const derived = useMemo(
    () => deriveDefinitionFromFlow(nodes, edges, roles),
    [nodes, edges, roles],
  );

  const {
    def,
    steps,
    loading,
    loadError,
    saving,
    saveError,
    savedAt,
    proposed,
    setField,
    addStep,
    updateStep,
    removeStep,
    moveStep,
    applyDerived,
    save,
  } = useFlowDefinitionDraft({
    flowId,
    canEdit,
    derived: nodes.length > 0 ? derived : null,
    onLeaveError: () =>
      toast({
        variant: 'destructive',
        title: '個別定義の最後の編集を保存できませんでした',
        description: '個別定義タブを開き直して内容を確認してください。',
      }),
  });

  // 次工程（渡し先ロール）の新規追加フォーム
  const [addingRole, setAddingRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [creatingRole, setCreatingRole] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  // 「フロー図から取り込む」: 手順・トリガー・担当・使用システム・INPUT/OUTPUT をフロー図で上書き。
  const handleImportFromFlow = useCallback(() => {
    const hasExisting =
      steps.length > 0 ||
      [def?.trigger, def?.owner, def?.system, def?.input, def?.output].some(
        (v) => (v ?? '').trim(),
      );
    if (
      hasExisting &&
      !window.confirm(
        'フロー図の内容で「手順・トリガー・担当・使用システム・INPUT・OUTPUT」を上書きします。よろしいですか？（個別に手入力した内容は失われます）',
      )
    ) {
      return;
    }
    applyDerived(derived);
  }, [derived, steps.length, def, applyDerived]);

  // 次工程ロールをその場で新規作成 → 作成したロール名を nextProcess に即セット。
  const handleCreateRole = useCallback(async () => {
    const trimmed = newRoleName.trim();
    if (!trimmed) {
      setRoleError('ロール名を入力してください');
      return;
    }
    setCreatingRole(true);
    setRoleError(null);
    try {
      const createdName = await onCreateRole(trimmed);
      if (createdName) setField('nextProcess', createdName);
      setNewRoleName('');
      setAddingRole(false);
    } catch (err) {
      setRoleError(err instanceof Error ? err.message : 'ロールの作成に失敗しました');
    } finally {
      setCreatingRole(false);
    }
  }, [newRoleName, onCreateRole, setField]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
      </div>
    );
  }

  if (loadError) {
    return (
      <Card className="bg-white border-red-200">
        <CardContent className="py-8 text-center">
          <p className="text-red-600">{loadError}</p>
        </CardContent>
      </Card>
    );
  }

  const d = def ?? { flowId, ...EMPTY_DEFINITION };

  return (
    <div className="space-y-4">
      {/* フロー図から自動生成（フローズ ↔ 業務記述書の相互反映） */}
      {nodes.length > 0 && (
        <Card className="border-blue-200 bg-blue-50/40">
          <CardContent className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-sm font-medium text-blue-900">
                <Wand2 className="h-4 w-4 text-blue-600" />
                フロー図から取り込む
              </div>
              <p className="text-xs text-blue-700/80">
                手順 {derived.doSteps.length} 件
                {derived.trigger ? `・トリガー「${derived.trigger}」` : ''}
                {derived.owner ? `・担当「${derived.owner}」` : ''}
                {derived.system ? `・システム「${derived.system}」` : ''}
                を検出。フロー図を編集したら再取り込みで業務定義へ同期できます。
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleImportFromFlow}
              disabled={!hasDerivableContent(derived)}
              className="shrink-0 border-blue-300 bg-white text-blue-700 hover:bg-blue-100"
            >
              <Wand2 className="mr-1.5 h-4 w-4" />
              フロー図から取り込む
            </Button>
          </CardContent>
        </Card>
      )}

      {/* 提案は保存されていない。編集するか保存を押したときに、ほかの項目と一緒に保存される */}
      {proposed.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 sm:flex-row sm:items-center sm:justify-between">
          <span>
            空欄の「{proposed.join('」「')}」に、フロー図からの提案を表示しています（まだ保存されていません）。
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void save()}
            disabled={saving}
            className="shrink-0 bg-white"
          >
            <Save className="mr-1.5 h-4 w-4" />
            この内容で保存
          </Button>
        </div>
      )}

      {/* 単一行テキスト項目（2カラム） */}
      <Card className="bg-white border-gray-200">
        <CardContent className="grid grid-cols-1 gap-4 py-5 md:grid-cols-2">
          {DEF_INPUT_FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <label className="text-sm font-medium text-gray-700">{f.label}</label>
              <Input
                value={(d[f.key] as string | null) ?? ''}
                placeholder={f.placeholder}
                onChange={(e) => setField(f.key, e.target.value)}
                className="text-gray-900"
              />
            </div>
          ))}

          {/* INPUT（何を受け取るか）= 情報種別マスタから選択（＋その場で新規追加） */}
          <div className="space-y-1">
            <label className="flex items-center gap-1 text-sm font-medium text-gray-700">
              INPUT（何を受け取るか）
              <HelpTooltip text="情報種別マスタから選びます。一覧に無ければ「＋」でその場で追加できます。選んだ名前がそのまま保存されます。" />
            </label>
            <InformationTypePicker
              projectId={projectId}
              informationTypes={informationTypes}
              value={(d.input as string | null) ?? null}
              valueMode="name"
              onChange={(v) => setField('input', v)}
              onCreated={onCreatedInformationType}
            />
          </div>

          {/* OUTPUT（何を渡すか）= 情報種別マスタから選択（＋その場で新規追加） */}
          <div className="space-y-1">
            <label className="flex items-center gap-1 text-sm font-medium text-gray-700">
              OUTPUT（何を渡すか）
              <HelpTooltip text="情報種別マスタから選びます。一覧に無ければ「＋」でその場で追加できます。選んだ名前がそのまま保存されます。" />
            </label>
            <InformationTypePicker
              projectId={projectId}
              informationTypes={informationTypes}
              value={(d.output as string | null) ?? null}
              valueMode="name"
              onChange={(v) => setField('output', v)}
              onCreated={onCreatedInformationType}
            />
          </div>

          {/* 次工程（誰に渡すか）= ロール選択（＋その場で新規追加） */}
          <div className="space-y-1 md:col-span-2">
            <label className="flex items-center gap-1 text-sm font-medium text-gray-700">
              次工程（誰に渡すか＝ロール）
              <HelpTooltip text="この業務の OUTPUT を次に受け取るロールを選びます。一覧に無ければ「＋新規追加」で作成できます。選んだロール名が保存されます。" />
            </label>
            <div className="flex items-center gap-1">
              <PickField
                label="次工程"
                options={textOptions(roles.map((r) => r.name), d.nextProcess as string | null)}
                value={(d.nextProcess as string | null) ?? ''}
                onChange={(v) => setField('nextProcess', v || null)}
                emptyLabel="— 未設定 —"
                className="min-h-9 flex-1"
              />
              {!addingRole && (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  title="新規ロールを追加"
                  onClick={() => {
                    setRoleError(null);
                    setNewRoleName('');
                    setAddingRole(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              )}
            </div>
            {addingRole && (
              <div className="mt-2 flex items-center gap-2">
                <Input
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="新しいロール名（例: 経理担当）"
                  className="h-9 text-gray-900"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void handleCreateRole();
                    }
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleCreateRole()}
                  disabled={creatingRole}
                >
                  {creatingRole && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                  追加して選択
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAddingRole(false);
                    setRoleError(null);
                  }}
                  disabled={creatingRole}
                >
                  キャンセル
                </Button>
              </div>
            )}
            {roleError && <p className="text-sm text-red-600">{roleError}</p>}
          </div>
        </CardContent>
      </Card>

      {/* 番号付き DO 手順 */}
      <Card className="bg-white border-gray-200">
        <CardContent className="space-y-3 py-5">
          <div className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
            DO（手順を番号順に）
            <HelpTooltip text="この業務で「実際に何をするか」を手順ごとに1行ずつ。↑↓で順序を入れ替え、不要な行は削除できます。" />
          </div>
          {steps.length === 0 ? (
            <p className="text-sm text-gray-400">手順がありません。「手順を追加」で1行目を作成してください。</p>
          ) : (
            <div className="space-y-2">
              {steps.map((step, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-6 shrink-0 text-right text-sm font-medium text-gray-500">
                    {i + 1}.
                  </span>
                  <Input
                    value={step}
                    onChange={(e) => updateStep(i, e.target.value)}
                    placeholder={`手順 ${i + 1}`}
                    className="text-gray-900"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => moveStep(i, -1)}
                    disabled={i === 0}
                    className="text-gray-500"
                    aria-label="上へ"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => moveStep(i, 1)}
                    disabled={i === steps.length - 1}
                    className="text-gray-500"
                    aria-label="下へ"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => removeStep(i)}
                    className="text-red-500 hover:text-red-600"
                    aria-label="削除"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>
          )}
          <Button type="button" variant="outline" size="sm" onClick={addStep} className="text-gray-600">
            <Plus className="mr-1.5 h-4 w-4" />
            手順を追加
          </Button>
        </CardContent>
      </Card>

      {/* 複数行テキスト項目 */}
      <Card className="bg-white border-gray-200">
        <CardContent className="grid grid-cols-1 gap-4 py-5 md:grid-cols-2">
          {DEF_TEXTAREA_FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <label className="text-sm font-medium text-gray-700">{f.label}</label>
              <Textarea
                value={(d[f.key] as string | null) ?? ''}
                placeholder={f.placeholder}
                rows={3}
                onChange={(e) => setField(f.key, e.target.value)}
                className="text-gray-900"
              />
            </div>
          ))}
        </CardContent>
      </Card>

      {/* 自動保存ステータス（編集すると自動で保存される。手動保存は不要。失敗時のみ「再保存」） */}
      <div className="flex items-center gap-3 text-sm">
        {saving ? (
          <span className="inline-flex items-center gap-1 text-gray-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            保存中…
          </span>
        ) : saveError ? (
          <>
            <span className="inline-flex items-center gap-1 text-red-600">
              <AlertCircle className="h-4 w-4" />
              {saveError}
            </span>
            <Button size="sm" variant="outline" onClick={() => void save()}>
              再保存
            </Button>
          </>
        ) : savedAt ? (
          <span className="inline-flex items-center gap-1 text-emerald-600">
            <Check className="h-4 w-4" />
            自動保存済み
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-gray-400">
            <Save className="h-4 w-4" />
            変更すると自動で保存されます
          </span>
        )}
      </div>
    </div>
  );
}

export default function ProjectFlowDetailPage() {
  const params = useParams();
  const router = useRouter();
  const projectId = params.projectId as string;
  const flowId = params.flowId as string;
  const { canEdit } = useReadOnly();
  // 閲覧専用時に編集系コールバックを無効化するためのヘルパー。
  // SwimlaneCanvas/DfdCanvas は全コールバックを ?. で呼ぶため、undefined を渡せば編集不可になる。
  const ro = <T,>(fn: T): T | undefined => (canEdit ? fn : undefined);

  // フロー図 / 業務定義 / 情報の地図(CRUOA) のタブ（DFD は /dfd?flow= で開く）。
  // URL の ?tab= と双方向同期し、左サイドメニューのフロー子タブ（メニューダウン）から
  // 各タブへ直接 deep-link できるようにする（?tab=definition / cruoa）。
  const [tabParam, setActiveTab] = useTabParam('flow');
  const activeTab: FlowTab = (FLOW_TAB_KEYS as readonly string[]).includes(tabParam)
    ? (tabParam as FlowTab)
    : 'flow';

  // このフローに紐づく画像・ファイルのギャラリー（フロー図タブのボタンで開く）。
  const [galleryOpen, setGalleryOpen] = useState(false);

  const [flowData, setFlowData] = useState<FlowData | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [roleOrderOpen, setRoleOrderOpen] = useState(false);
  const [otherFlows, setOtherFlows] = useState<FlowSummary[]>([]);

  // ノードの画像添付（ノードID → 画像）。ノード右上にバッジを出し、ホバーで拡大プレビューする。
  const [nodeImages, setNodeImages] = useState<Map<string, NodeImageRef[]>>(new Map());
  // ノード集合が変わったときだけまとめて取得（編集のたびの flowData 変化では再取得しない）。
  const flowNodeIdsKey = (flowData?.nodes ?? []).map((n) => n.id).join(',');
  useEffect(() => {
    if (!projectId || !flowNodeIdsKey) {
      setNodeImages(new Map());
      return;
    }
    const ids = flowNodeIdsKey.split(',');
    let cancelled = false;
    (async () => {
      const results = await Promise.all(
        ids.map((id) =>
          nodeAttachmentApi
            .list(projectId, 'FLOW_NODE', id)
            .then((rows) => [id, rows] as const)
            .catch(() => [id, []] as const),
        ),
      );
      if (cancelled) return;
      const map = new Map<string, NodeImageRef[]>();
      for (const [id, rows] of results) {
        const imgs = rows
          .filter((r) => r.attachment && r.attachment.kind === 'IMAGE')
          .map((r) => ({
            id: r.attachment!.id,
            url: r.attachment!.url,
            filename: r.attachment!.displayName || r.attachment!.filename,
          }));
        if (imgs.length) map.set(id, imgs);
      }
      setNodeImages(map);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, flowNodeIdsKey]);
  const [informationTypes, setInformationTypes] = useState<InformationType[]>([]);
  // システムマスタ（ロールの type==='SYSTEM' のとき紐づけ先選択肢）
  const [systems, setSystems] = useState<SystemMaster[]>([]);
  // 注釈（付箋・コメント）。flowData.nodes/edges とは別系統で扱う（整形/転置/Undo-Redo 対象外）。
  const [annotations, setAnnotations] = useState<FlowAnnotation[]>([]);
  // プロジェクトの API エンドポイント一覧（矢印×API 紐づけの選択肢。コードカタログで抽出済み）。
  const [apiEndpoints, setApiEndpoints] = useState<ApiEndpointItem[]>([]);
  // フロー単位の担当者（FlowStakeholder の多対多）用のステークホルダー一覧。
  const [stakeholders, setStakeholders] = useState<Stakeholder[]>([]);
  // 担当者ピッカー（ポップオーバ）の開閉と表示座標（portal + fixed でヘッダーのクリップ回避）。
  const [assigneePickerOpen, setAssigneePickerOpen] = useState(false);
  const [assigneePickerPos, setAssigneePickerPos] = useState<{ top: number; left: number } | null>(null);
  // 担当者保存中フラグ（連打レース防止＝replace-all の取りこぼし防止）。
  const [assigneeSaving, setAssigneeSaving] = useState(false);
  // 担当者保存エラー（ページ全体の error とは分離。失敗してもエディタは落とさず、担当者の横に小さく表示）。
  const [assigneeError, setAssigneeError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mermaidCode, setMermaidCode] = useState<string | null>(null);
  const [showMermaid, setShowMermaid] = useState(false);

  // 図に出さないロール（選んだ内容はフローごとに localStorage へ。選んでいなければ、使っていないロール）
  const [hiddenRoleIds, setHiddenRoleIds] = useState<string[]>([]);
  const [showRolePanel, setShowRolePanel] = useState(false);
  // ロール選択モーダルの検索クエリ。
  const [roleQuery, setRoleQuery] = useState('');

  // ロールのチェックを外したとき、そのロールに属するノードを再割当するダイアログ
  const [reassign, setReassign] = useState<{
    roleId: string;
    nodes: { id: string; label: string; targetRoleId: string }[];
  } | null>(null);
  const [reassignBusy, setReassignBusy] = useState(false);
  // 「このノードをこのロールのレーンへ移すならどこか」をキャンバスに尋ねる（レーンの帯はキャンバスが持つ）。
  const lanePositionRef = useRef<LanePositionFor | null>(null);

  // Mermaid から生成ダイアログ
  const [showMermaidImport, setShowMermaidImport] = useState(false);
  const [mermaidImportText, setMermaidImportText] = useState('');
  const [mermaidImporting, setMermaidImporting] = useState(false);
  const [mermaidImportError, setMermaidImportError] = useState<string | null>(null);
  // 'mermaid': Mermaid記法を解析 / 'text': 自然言語からAI生成（ipro-bot連携時はIPLoT頭脳が効く）
  const [mermaidImportMode, setMermaidImportMode] = useState<'mermaid' | 'text'>('mermaid');

  const [howToOpen, setHowToOpen] = useState(false);

  const getHeaders = useCallback(() => {
    const token = localStorage.getItem('accessToken');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  // 編集操作の保存失敗をユーザーへ知らせる（以前は console.error だけで、画面は黙って
  // 元に戻る/戻らないままだった）。ページ全体の error（エディタごと差し替え）には触れない。
  const { toast } = useToast();
  const notifySaveError = useCallback(
    (title: string, description = 'サーバーの状態に戻しました。もう一度お試しください。') => {
      toast({ variant: 'destructive', title, description });
    },
    [toast],
  );

  // fetchFlowData の世代番号。応答が届いた時点で自分が最新の呼び出しでなければ結果を捨てる
  // （遅れて届いた古い応答が新しい状態や別フローの表示を上書きするのを防ぐ）。
  const fetchSeqRef = useRef(0);

  // ロール一覧取得（フロー途中でのロール追加後の再取得でも再利用する）
  const fetchRoles = useCallback(async (): Promise<Role[] | undefined> => {
    const headers = getHeaders();
    const rolesRes = await fetch(`${API_URL}/api/roles/project/${projectId}`, { headers });
    if (rolesRes.ok) {
      const rolesData = (await rolesRes.json()) as Role[];
      setRoles(rolesData);
      return rolesData;
    }
    return undefined;
  }, [projectId, getHeaders]);

  // 注釈（付箋・コメント）一覧を取得（GET /business-flows/:flowId/annotations）。
  // flowData.nodes/edges とは別系統。フローデータ取得・フロー切替時に併せて読む。
  // 失敗を知らせてから投げ直す（キャンバス側の入力欄を閉じずに残してもらうため）。
  const request = useNotifyingRequest();
  const requestOrNotify = useCallback(
    async (...args: Parameters<typeof request>): Promise<void> => {
      if (!(await request(...args))) throw new Error(args[0]);
    },
    [request]
  );

  const fetchAnnotations = useCallback(async (id: string, isCurrent?: () => boolean) => {
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/business-flows/${id}/annotations`, { headers });
      if (!res.ok) return;
      const data = (await res.json()) as FlowAnnotation[];
      // 古い呼び出し（別フロー/前世代）の応答なら捨てる。
      if (isCurrent && !isCurrent()) return;
      setAnnotations(Array.isArray(data) ? data : []);
    } catch (err) {
      // 注釈の取得失敗はフロー描画の致命ではない（付箋が出ないだけ）
      console.error('Failed to fetch annotations:', err);
    }
  }, [getHeaders]);

  // フローデータを取得
  // silent=true（Undo/Redo の restore 直後の再取得）では全画面ローディングを出さず、
  // 図がちらつかないようにする（キャンバスは前回状態を保ったまま差し替わる）。
  const fetchFlowData = useCallback(async (id: string, silent = false) => {
    const seq = ++fetchSeqRef.current;
    const isCurrent = () => seq === fetchSeqRef.current;
    if (!silent) setLoading(true);
    setError(null);

    try {
      const headers = getHeaders();

      // フローデータ取得
      const flowRes = await fetch(`${API_URL}/api/business-flows/${id}`, { headers });
      if (!flowRes.ok) throw new Error('Failed to fetch flow data');
      const flow = await flowRes.json();
      // より新しい fetchFlowData が始まっていれば、この（古い）応答は反映しない。
      if (!isCurrent()) return;

      // ロール取得（関数化した fetchRoles を再利用）
      await fetchRoles();
      // 注釈（付箋・コメント）も併せて取得（別系統）
      await fetchAnnotations(id, isCurrent);

      if (!isCurrent()) return;
      setFlowData(flow);
    } catch (err) {
      if (isCurrent()) setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [getHeaders, fetchRoles, fetchAnnotations]);

  // 担当者ピッカー用のステークホルダー一覧取得（プロジェクト全体）。
  const fetchStakeholders = useCallback(async () => {
    try {
      setStakeholders(await listStakeholders(projectId));
    } catch {
      /* 担当者一覧の取得失敗は致命ではない（ピッカーが空になるだけ） */
    }
  }, [projectId]);

  // stakeholderId → ステークホルダー（チップ／ピッカーの名前解決）。
  const stakeholderById = useMemo(
    () => new Map(stakeholders.map((s) => [s.id, s])),
    [stakeholders],
  );

  // フロー担当者トグル（楽観更新 → setFlowStakeholders で保存、失敗時はフロー再取得で巻き戻す）。
  const toggleAssignee = useCallback(
    async (stakeholderId: string) => {
      if (!flowData) return;
      // 保存中の連打は無視（replace-all の取りこぼし防止）。
      if (assigneeSaving) return;
      setAssigneeSaving(true);
      // 直前の担当者保存エラーはクリア（再操作のたびにリセット）。
      setAssigneeError(null);
      const cur = (flowData.assignees ?? []).map((a) => a.stakeholderId);
      const nextIds = cur.includes(stakeholderId)
        ? cur.filter((x) => x !== stakeholderId)
        : [...cur, stakeholderId];
      // 楽観更新。既存担当者のサーバ提供名は温存し、未取得の stakeholders で「（不明）」化させない。
      setFlowData((prev) => {
        if (!prev) return prev;
        const prevNames = new Map((prev.assignees ?? []).map((a) => [a.stakeholderId, a.name]));
        return {
          ...prev,
          assignees: nextIds.map((id, i) => ({
            stakeholderId: id,
            name: prevNames.get(id) || stakeholderById.get(id)?.name || '',
            order: i,
          })),
        };
      });
      try {
        const { assignees } = await setFlowStakeholders(flowData.id, nextIds);
        setFlowData((prev) => (prev ? { ...prev, assignees } : prev));
      } catch {
        // ページ全体の error には触れない（エディタを落とさない）。専用 state でチップ脇に表示。
        setAssigneeError('担当者の保存に失敗しました');
        await fetchFlowData(flowData.id, true);
      } finally {
        setAssigneeSaving(false);
      }
    },
    [flowData, assigneeSaving, stakeholderById, fetchFlowData],
  );

  // Mermaid出力取得
  const fetchMermaid = useCallback(async () => {
    if (!flowData) return;

    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/mermaid`, { headers });
      if (!res.ok) throw new Error('Failed to fetch mermaid');
      const data = await res.json();
      setMermaidCode(data.mermaid);
      setShowMermaid(true);
    } catch (err) {
      console.error('Failed to fetch mermaid:', err);
      notifySaveError('Mermaid を出力できませんでした', RETRY);
    }
  }, [flowData, getHeaders, notifySaveError]);

  // プロジェクトの他フロー一覧（連携先フローピッカー用）
  const fetchOtherFlows = useCallback(async () => {
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/business-flows/project/${projectId}/all`, { headers });
      if (!res.ok) return;
      const data = (await res.json()) as FlowSummary[];
      setOtherFlows(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to fetch project flows:', err);
    }
  }, [projectId, getHeaders]);

  // プロジェクトの情報種別マスタ（ノードINPUT/OUTPUTの多選択用）
  const fetchInformationTypes = useCallback(async () => {
    try {
      setInformationTypes(await informationTypeApi.list(projectId));
    } catch {
      /* 情報種別の取得失敗は致命ではない（多選択が空になるだけ） */
    }
  }, [projectId]);

  // プロジェクトのシステムマスタ（ロール編集の type==='SYSTEM' 紐づけ用）
  const fetchSystems = useCallback(async () => {
    try {
      setSystems(await systemApi.list(projectId));
    } catch {
      /* システムの取得失敗は致命ではない（system セレクトが空になるだけ） */
    }
  }, [projectId]);

  // プロジェクトの API エンドポイント一覧（矢印×API 紐づけセクションの選択肢）
  const fetchApiEndpoints = useCallback(async () => {
    try {
      setApiEndpoints(await listApiEndpoints(projectId));
    } catch {
      /* API一覧の取得失敗は致命ではない（API セクションの選択肢が空になるだけ） */
    }
  }, [projectId]);

  // 初期読み込み
  useEffect(() => {
    if (flowId) {
      fetchFlowData(flowId);
    }
  }, [flowId, fetchFlowData]);

  useEffect(() => {
    if (projectId) fetchOtherFlows();
  }, [projectId, fetchOtherFlows]);

  useEffect(() => {
    if (projectId) fetchInformationTypes();
  }, [projectId, fetchInformationTypes]);

  useEffect(() => {
    if (projectId) fetchSystems();
  }, [projectId, fetchSystems]);

  useEffect(() => {
    if (projectId) fetchApiEndpoints();
  }, [projectId, fetchApiEndpoints]);

  useEffect(() => {
    if (projectId) fetchStakeholders();
  }, [projectId, fetchStakeholders]);

  // フロー切替（ドリルダウン／戻る）時に担当者ピッカーを閉じる（旧座標・別フローの誤表示防止）。
  useEffect(() => {
    setAssigneePickerOpen(false);
    setAssigneePickerPos(null);
  }, [flowData?.id]);

  // ピッカー表示中はスクロール／リサイズで閉じる（fixed の座標ずれ・はみ出し防止）。
  useEffect(() => {
    if (!assigneePickerOpen) return;
    const close = () => setAssigneePickerOpen(false);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [assigneePickerOpen]);

  // フロー情報の更新
  const handleFlowUpdate = useCallback(
    async (id: string, name: string, description?: string) => {
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${id}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ name, description }),
        });

        if (!res.ok) throw new Error('Failed to update flow');
        fetchFlowData(id);
      } catch (err) {
        console.error('Failed to update flow:', err);
        notifySaveError('フロー名・説明の保存に失敗しました');
        await fetchFlowData(id, true);
      }
    },
    [fetchFlowData, getHeaders, notifySaveError]
  );

  // エッジラベル更新
  const handleEdgeLabelUpdate = useCallback(
    async (edgeId: string, label: string) => {
      if (!flowData) return;
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/edges/${edgeId}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ label }),
        });

        if (!res.ok) throw new Error('Failed to update edge label');
        // 楽観更新（全体再取得＝キャンバス全再描画を避ける）。
        setFlowData((prev) =>
          prev
            ? {
                ...prev,
                edges: prev.edges.map((e) =>
                  e.id === edgeId ? applyEdgePatch(e, { label }) : e
                ),
              }
            : prev
        );
      } catch (err) {
        console.error('Failed to update edge label:', err);
        notifySaveError('矢印のラベルの保存に失敗しました');
        if (flowData) fetchFlowData(flowData.id, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // エッジ更新（運ぶ情報種別 informationTypeId / ラベル）
  // PUT /api/business-flows/:flowId/edges/:edgeId に変化したフィールドのみ送る。
  // informationTypeId は null で「未設定」を表す（undefined のキーは送らない）。
  // 情報種別を設定したら、source ノードの OUTPUT・target ノードの INPUT として
  // 情報種別リンクへ非破壊マージする（既にあれば何もしない）。
  const handleEdgeUpdate = useCallback(
    async (
      edgeId: string,
      patch: {
        informationTypeId?: string | null;
        label?: string;
        pathStyle?: string | null;
        labelT?: number | null;
        infoT?: number | null;
      }
    ) => {
      if (!flowData) return;
      // 情報種別を実値で設定する場合以外（pathStyle / labelT・infoT のドラッグ / label /
      // 情報種別クリア）は、PUT の前にローカルへ楽観反映する（全体再取得を避けつつ、
      // ラベル位置ドラッグの確定値が即座に props へ届くようにする）。失敗時は再取得で巻き戻す。
      const optimistic = !patch.informationTypeId;
      if (optimistic) {
        setFlowData((prev) =>
          prev
            ? {
                ...prev,
                edges: prev.edges.map((e) =>
                  e.id === edgeId ? applyEdgePatch(e, patch) : e
                ),
              }
            : prev
        );
      }
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/edges/${edgeId}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(patch),
        });
        if (!res.ok) throw new Error('Failed to update edge');

        // 情報種別を設定した場合のみ、source/target ノードの INPUT/OUTPUT へ非破壊同期。
        // ノードの現在の informationLinks（フロー詳細に含まれる）を読み、無ければ追加して
        // replace-all（PUT .../information-links）でマージ保存する。既にあれば送らない。
        const infoId = patch.informationTypeId;
        if (infoId) {
          const edge = flowData.edges.find((e) => e.id === edgeId);
          if (edge) {
            const ensure = async (
              nodeId: string,
              direction: FlowLinkDirection
            ) => {
              const node = flowData.nodes.find((n) => n.id === nodeId);
              if (!node) return;
              const existing = node.informationLinks ?? [];
              const has = existing.some(
                (l) => l.informationTypeId === infoId && l.direction === direction
              );
              if (has) return;
              // 既存リンクを保ったまま、無い方向に当該情報種別を末尾追加して replace-all 保存。
              const links = [
                ...existing.map((l) => ({
                  informationTypeId: l.informationTypeId,
                  direction: l.direction,
                  order: l.order,
                })),
                {
                  informationTypeId: infoId,
                  direction,
                  order: existing.filter((l) => l.direction === direction).length,
                },
              ];
              const r = await fetch(
                `${API_URL}/api/business-flows/${flowData.id}/nodes/${nodeId}/information-links`,
                { method: 'PUT', headers, body: JSON.stringify({ links }) }
              );
              if (!r.ok) throw new Error('Failed to sync node information link');
            };
            await Promise.all([
              ensure(edge.sourceNodeId, 'OUTPUT'),
              ensure(edge.targetNodeId, 'INPUT'),
            ]);
          }
          // 情報種別を「実値で設定」した時のみ、名前解決＋ノード IN/OUT 反映のため再取得する。
          fetchFlowData(flowData.id);
          return;
        }

        // それ以外は冒頭で楽観反映済み。
      } catch (err) {
        console.error('Failed to update edge:', err);
        notifySaveError('矢印の保存に失敗しました');
        if (flowData) await fetchFlowData(flowData.id, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // 矢印×API 紐づけの全置換保存（PUT /flow-edges/:id/api-links）。
  // 成功時はレスポンスのリンク一覧で flowData.edges[].apiLinks を楽観更新し、
  // 再取得のちらつき（キャンバス全体の再描画）を避ける。失敗時はサーバ状態へ戻す。
  const handleSaveEdgeApiLinks = useCallback(
    async (edgeId: string, apiEndpointIds: string[]) => {
      try {
        const links = await updateEdgeApiLinks(edgeId, apiEndpointIds);
        setFlowData((prev) =>
          prev
            ? {
                ...prev,
                edges: prev.edges.map((e) =>
                  e.id === edgeId ? { ...e, apiLinks: links } : e
                ),
              }
            : prev
        );
      } catch (err) {
        console.error('Failed to update edge api links:', err);
        notifySaveError('矢印と API の紐づけの保存に失敗しました');
        if (flowData) fetchFlowData(flowData.id, true);
      }
    },
    [flowData, fetchFlowData, notifySaveError]
  );

  // ノードロール更新
  const handleNodeRoleUpdate = useCallback(
    async (nodeId: string, roleId: string) => {
      if (!flowData) return;
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/nodes/${nodeId}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ roleId }),
        });

        if (!res.ok) throw new Error('Failed to update node role');
        fetchFlowData(flowData.id);
      } catch (err) {
        console.error('Failed to update node role:', err);
        notifySaveError('ロールの変更に失敗しました', RETRY);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // ノード更新（ラベル/種別/ロール/自由配置位置/並び順/メタデータ）
  // SwimlaneCanvas が右サイドバー保存・ドラッグ完了（positionX/positionY/roleId 変更）で呼ぶ
  const handleNodeUpdate = useCallback(
    async (
      nodeId: string,
      patch: {
        label?: string;
        type?: string;
        /** null は割当を外す。 */
        roleId?: string | null;
        order?: number;
        positionX?: number;
        positionY?: number;
        /** マウスリサイズ後の描画幅/高さ（PUT node で永続化）。 */
        width?: number;
        height?: number;
        processingTime?: string | null;
        handledCount?: string | null;
        supplement?: string | null;
        metadata?: Record<string, unknown>;
      }
    ) => {
      if (!flowData) return;
      const flowId = flowData.id;
      // 移動/リサイズ/レーン変更だけのパッチは、サーバ再取得せずローカルへ楽観反映する。
      // （毎回フル再取得するとキャンバスが丸ごと再構築されて一瞬チラつく。
      //   複数選択ドラッグではノード数ぶん再取得が走っていた）
      // 反映は PUT の「前」に行う: 応答待ちの間に別ノードの保存応答などで再同期が走ると、
      // まだ flowData に入っていないこのノードが元の位置へ一瞬（失敗時は恒久的に）戻っていた。
      const MOVE_KEYS = new Set(['positionX', 'positionY', 'roleId', 'width', 'height']);
      const isMoveOnly = Object.keys(patch).every((k) => MOVE_KEYS.has(k));
      if (isMoveOnly) {
          setFlowData((prev) =>
            prev
              ? {
                  ...prev,
                  nodes: prev.nodes.map((n) =>
                    n.id === nodeId
                      ? {
                          ...n,
                          ...(patch.positionX !== undefined ? { positionX: patch.positionX } : {}),
                          ...(patch.positionY !== undefined ? { positionY: patch.positionY } : {}),
                          ...(patch.width !== undefined ? { width: patch.width } : {}),
                          ...(patch.height !== undefined ? { height: patch.height } : {}),
                          ...(patch.roleId === null ? { roleId: undefined, role: undefined } : {}),
                          ...(patch.roleId
                            ? {
                                roleId: patch.roleId,
                                role: roles.find((r) => r.id === patch.roleId) ?? n.role,
                              }
                            : {}),
                        }
                      : n
                  ),
                }
              : prev
          );
      }
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowId}/nodes/${nodeId}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify(patch),
        });

        if (!res.ok) throw new Error('Failed to update node');
        if (!isMoveOnly) {
          // ラベル/種別/メタデータ等の構造変更は従来どおり再取得で整合させる
          fetchFlowData(flowId);
        }
      } catch (err) {
        // 失敗時はサーバの真実へ巻き戻し、ユーザーへ知らせる。
        console.error('Failed to update node:', err);
        notifySaveError('ノードの保存に失敗しました');
        await fetchFlowData(flowId, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, roles, notifySaveError]
  );

  // 「整形」: 全ノードの位置/ロール/順序を一括保存（PUT /:flowId/nodes/positions）。
  // SwimlaneCanvas が computeFlowLayout の綺麗な座標を渡してくる（ぐちゃぐちゃ修正の安全網）。
  // 体感速度のため先にローカルへ楽観反映して即座に動かし、保存は裏で行う
  // （以前は PUT → フロー/ロール/注釈の全再取得を待つまで 1〜3 秒キャンバスが動かなかった）。
  const handleTidyNodes = useCallback(
    async (
      positions: Array<{
        id: string;
        positionX: number;
        positionY: number;
        roleId?: string | null;
        order?: number;
      }>,
      // 接続辺を「自動」へ戻す矢印（任意）。位置保存と同一リクエストで送る。
      edges?: Array<{
        id: string;
        sourceHandle?: string | null;
        targetHandle?: string | null;
      }>
    ) => {
      if (!flowData) return;
      const flowId = flowData.id;
      // 1) 楽観反映: flowData に新レイアウトをマージ → キャンバスは即座に整形後の姿になる。
      //    （SwimlaneCanvas の effectivePositions は flowData.nodes 由来のため、これで十分）
      const posById = new Map(positions.map((p) => [p.id, p]));
      const edgeById = new Map((edges ?? []).map((e) => [e.id, e]));
      setFlowData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          nodes: prev.nodes.map((n) => {
            const p = posById.get(n.id);
            if (!p) return n;
            return {
              ...n,
              positionX: p.positionX,
              positionY: p.positionY,
              ...(p.order !== undefined ? { order: p.order } : {}),
              ...(p.roleId !== undefined
                ? {
                    roleId: p.roleId ?? undefined,
                    role: p.roleId ? roles.find((r) => r.id === p.roleId) ?? n.role : undefined,
                  }
                : {}),
            };
          }),
          edges: prev.edges.map((e) => {
            const pe = edgeById.get(e.id);
            if (!pe) return e;
            return {
              ...e,
              ...(pe.sourceHandle !== undefined ? { sourceHandle: pe.sourceHandle } : {}),
              ...(pe.targetHandle !== undefined ? { targetHandle: pe.targetHandle } : {}),
            };
          }),
        };
      });
      // 2) 保存（返す Promise は SwimlaneCanvas の layoutSaving 連打ガードに使われる。
      //    保存完了前に次の整形/縦横が走って PUT が競合しないよう、PUT の完了までを含める）。
      try {
        const headers = getHeaders();
        const res = await fetch(
          `${API_URL}/api/business-flows/${flowId}/nodes/positions`,
          {
            method: 'PUT',
            headers,
            body: JSON.stringify(
              edges && edges.length > 0 ? { positions, edges } : { positions }
            ),
          }
        );
        if (!res.ok) throw new Error('Failed to tidy node positions');
        // 成功時は再取得しない（楽観反映済み＝サーバと同一。整形はロール/注釈を変えない）。
      } catch (err) {
        // 失敗時のみサーバの真実へ巻き戻す（静かに再取得）。
        console.error('Failed to tidy node positions:', err);
        notifySaveError('レイアウトの保存に失敗しました');
        await fetchFlowData(flowId, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, roles, notifySaveError]
  );

  // ノード作成（構造ベース：位置はサーバ側0固定、描画は自動レイアウト）
  const handleNodeCreate = useCallback(
    async (input: {
      type: string;
      roleId?: string;
      afterNodeId?: string;
      /** 右クリックした場所（flow 座標・左上基準）。指定時はそこへ生成する。 */
      position?: { x: number; y: number };
    }) => {
      if (!flowData) return;
      const { type, roleId, position } = input;
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/nodes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            type,
            label: type === 'DECISION' ? '条件分岐' : type === 'SYSTEM_INTEGRATION' ? 'システム連携' : '新規処理',
            // 位置未指定（0,0）は「未配置」扱いで整形シード位置に表示される。
            positionX: position?.x ?? 0,
            positionY: position?.y ?? 0,
            ...(roleId ? { roleId } : {}),
          }),
        });

        if (!res.ok) throw new Error('Failed to create node');
        fetchFlowData(flowData.id);
      } catch (err) {
        console.error('Failed to create node:', err);
        notifySaveError('ノードを追加できませんでした', RETRY);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // ノード削除
  const handleNodeDelete = useCallback(
    async (nodeId: string) => {
      if (!flowData) return;
      const flowId = flowData.id;
      // 楽観反映: ノードと接続矢印を即座に消す（サーバ側はカスケード削除。
      // 全再取得を待つとキャンバスが固まって見えるため先にローカルへ反映する）。
      setFlowData((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.filter((n) => n.id !== nodeId),
              edges: prev.edges.filter(
                (e) => e.sourceNodeId !== nodeId && e.targetNodeId !== nodeId
              ),
            }
          : prev
      );
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowId}/nodes/${nodeId}`, {
          method: 'DELETE',
          headers,
        });
        if (!res.ok) throw new Error('Failed to delete node');
      } catch (err) {
        // 失敗時のみサーバの真実へ巻き戻す（静かに再取得）。
        console.error('Failed to delete node:', err);
        notifySaveError('ノードの削除に失敗しました');
        await fetchFlowData(flowId, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // エッジ作成（ドラッグで使った接続側ハンドル sourceHandle/targetHandle も保存）
  const handleEdgeCreate = useCallback(
    async (
      sourceNodeId: string,
      targetNodeId: string,
      handles?: { sourceHandle?: string | null; targetHandle?: string | null }
    ) => {
      if (!flowData) return;
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/edges`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sourceNodeId,
            targetNodeId,
            ...(handles?.sourceHandle ? { sourceHandle: handles.sourceHandle } : {}),
            ...(handles?.targetHandle ? { targetHandle: handles.targetHandle } : {}),
          }),
        });

        if (!res.ok) throw new Error('Failed to create edge');
        // 楽観更新: サーバが返した新エッジをローカルへ追加（全体再取得＝キャンバス全再描画を避ける）。
        const created = await res.json().catch(() => null);
        if (created?.id) {
          setFlowData((prev) =>
            prev
              ? {
                  ...prev,
                  edges: [
                    ...prev.edges,
                    {
                      id: created.id,
                      sourceNodeId,
                      targetNodeId,
                      sourceHandle: created.sourceHandle ?? handles?.sourceHandle ?? null,
                      targetHandle: created.targetHandle ?? handles?.targetHandle ?? null,
                      label: created.label ?? undefined,
                      condition: created.condition ?? undefined,
                      informationTypeId: created.informationTypeId ?? null,
                      informationType: created.informationType ?? null,
                      pathStyle: created.pathStyle ?? null,
                      labelT: created.labelT ?? null,
                      infoT: created.infoT ?? null,
                      apiLinks: created.apiLinks ?? [],
                    },
                  ],
                }
              : prev
          );
        } else {
          // レスポンスが想定外なら従来どおり再取得でフォールバック。
          fetchFlowData(flowData.id, true);
        }
      } catch (err) {
        console.error('Failed to create edge:', err);
        notifySaveError('矢印を追加できませんでした', RETRY);
        if (flowData) fetchFlowData(flowData.id, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // ハンドルから空き場所にドロップ → ノード自動生成＋接続（Whimsical風） ②
  // 既存エンドポイントのみ再利用: POST /:flowId/nodes（位置・ロール指定）で新ノードを作り、
  // POST /:flowId/edges（最近接サイドハンドル付き）で 開始ノード → 新ノード を接続する。
  // schema/endpoint は不変。
  const handleCreateConnectedNode = useCallback(
    async (input: {
      sourceNodeId: string;
      sourceHandle: string;
      targetHandle: string;
      position: { x: number; y: number };
      roleId?: string;
    }) => {
      if (!flowData) return;
      try {
        const headers = getHeaders();
        // 1) 新ノード（PROCESS）をドロップ座標・開始ノードと同じロールで生成
        const createRes = await fetch(`${API_URL}/api/business-flows/${flowData.id}/nodes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            type: 'PROCESS',
            label: '新規処理',
            positionX: input.position.x,
            positionY: input.position.y,
            ...(input.roleId ? { roleId: input.roleId } : {}),
          }),
        });
        if (!createRes.ok) throw new Error('Failed to create node');
        const created = await createRes.json();
        const newNodeId: string | undefined = created?.id;
        if (!newNodeId) throw new Error('Created node has no id');

        // 2) 開始ノード → 新ノード を接続（ドラッグで使った開始ハンドル側を保存）
        const edgeRes = await fetch(`${API_URL}/api/business-flows/${flowData.id}/edges`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sourceNodeId: input.sourceNodeId,
            targetNodeId: newNodeId,
            sourceHandle: input.sourceHandle,
            targetHandle: input.targetHandle,
          }),
        });
        if (!edgeRes.ok) throw new Error('Failed to connect to new node');

        fetchFlowData(flowData.id);
      } catch (err) {
        console.error('Failed to create connected node:', err);
        notifySaveError('ノードを追加してつなぐ操作に失敗しました', RETRY);
        // ノードだけ作られて矢印で失敗した場合も、いまの状態を見せる。
        await fetchFlowData(flowData.id, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // エッジ再ルーティング（端点ドラッグで source/target ノード・接続側を付け替え）
  // PATCH /api/business-flows/:flowId/edges/:edgeId で sourceNodeId/targetNodeId/
  // sourceHandle/targetHandle を更新 → 再取得。
  const handleReconnectEdge = useCallback(
    async (
      edgeId: string,
      next: {
        sourceNodeId: string;
        targetNodeId: string;
        sourceHandle?: string | null;
        targetHandle?: string | null;
      }
    ) => {
      if (!flowData) return;
      const flowId = flowData.id;
      // 楽観反映を先に行い、矢印の付け替え（端点・接続辺）を即座に描画へ反映する。
      // PATCH は裏で実行し、失敗時のみサーバの真実へ巻き戻す。
      setFlowData((prev) =>
        prev
          ? {
              ...prev,
              edges: prev.edges.map((e) =>
                e.id === edgeId
                  ? {
                      ...e,
                      sourceNodeId: next.sourceNodeId,
                      targetNodeId: next.targetNodeId,
                      sourceHandle: next.sourceHandle ?? null,
                      targetHandle: next.targetHandle ?? null,
                    }
                  : e
              ),
            }
          : prev
      );
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowId}/edges/${edgeId}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            sourceNodeId: next.sourceNodeId,
            targetNodeId: next.targetNodeId,
            sourceHandle: next.sourceHandle ?? null,
            targetHandle: next.targetHandle ?? null,
          }),
        });
        if (!res.ok) throw new Error('Failed to reconnect edge');
      } catch (err) {
        console.error('Failed to reconnect edge:', err);
        notifySaveError('矢印の付け替えに失敗しました');
        await fetchFlowData(flowId, true);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // エッジ削除（ノード位置を維持するためローカルで更新）
  const handleEdgeDelete = useCallback(
    async (edgeId: string) => {
      if (!flowData) return;
      const flowId = flowData.id;
      // 楽観反映: ノード位置を維持するためローカルでエッジを削除（再取得しない）。
      setFlowData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          edges: prev.edges.filter((e) => e.id !== edgeId),
        };
      });
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowId}/edges/${edgeId}`, {
          method: 'DELETE',
          headers,
        });

        if (!res.ok) throw new Error('Failed to delete edge');
      } catch (err) {
        // 失敗時はサーバの真実へ巻き戻し（矢印を復活させ）、ユーザーへ知らせる。
        console.error('Failed to delete edge:', err);
        notifySaveError('矢印の削除に失敗しました');
        await fetchFlowData(flowId, true);
      }
    },
    [flowData, getHeaders, fetchFlowData, notifySaveError]
  );

  // 接続線（エッジ）の途中に PROCESS ノードを挿入する。
  // source→target の既存エッジを、source→新ノード→target に繋ぎ替える。
  // - 新ノードの roleId は source ノードのロールを引き継ぐ
  // - 位置は source/target の中点（自由配置）
  // - 元エッジは削除せず「source→新ノード」へ付け替え（ラベル/条件/情報種別/API 紐づけを保持）、
  //   「新ノード→target」を新規作成する
  // - order は整数（source.order + 1。必要なら後続を 1 ずつ後ろへ振り直す）
  // - 途中で失敗したら付け替えを戻して新ノードを削除する（孤立ノードを残さない）
  const handleInsertNodeOnEdge = useCallback(
    async (edgeId: string) => {
      if (!flowData) return;
      const flowId = flowData.id;
      const edge = flowData.edges.find((e) => e.id === edgeId);
      if (!edge) return;
      const source = flowData.nodes.find((n) => n.id === edge.sourceNodeId);
      const target = flowData.nodes.find((n) => n.id === edge.targetNodeId);
      if (!source || !target) return;

      const headers = getHeaders();

      // 各ノードの中心座標（左上座標 + 半サイズ）。リサイズ済みノードは実サイズで求める。
      // 既定サイズは SwimlaneCanvas の描画サイズと揃える（156×52）。
      const NODE_W = 156;
      const NODE_H = 52;
      const centerOf = (n: FlowDataNode) => {
        const w = typeof n.width === 'number' && n.width > 0 ? n.width : NODE_W;
        const h = typeof n.height === 'number' && n.height > 0 ? n.height : NODE_H;
        return { x: (n.positionX ?? 0) + w / 2, y: (n.positionY ?? 0) + h / 2 };
      };
      const sCenter = centerOf(source);
      const tCenter = centerOf(target);
      // 新ノード N の中心は A,B 中心の中間（同じレーン/行に収まるよう中点に置く）。
      const nCenter = {
        x: (sCenter.x + tCenter.x) / 2,
        y: (sCenter.y + tCenter.y) / 2,
      };
      // 新ノードの保存座標（左上基準）。
      const midX = nCenter.x - NODE_W / 2;
      const midY = nCenter.y - NODE_H / 2;

      // order は Int。以前は (source+target)/2 を送っており、隣接 order（0 と 1。Mermaid/AI
      // 取り込みのフローは連番）で 0.5 になって保存が 500 → 新ノードだけ残る孤立状態になった。
      // 整数の新 order と、空きを作るための後続ノードの振り直しを求める。
      const orderPlan = planInsertOrder(flowData.nodes, source.id, target.id);

      // 途中で失敗したときに巻き戻すための進捗。
      let newNodeId: string | undefined;
      let retargeted = false;
      try {
        // 1) 新しい PROCESS ノードを作成（roleId は source を引き継ぐ）
        const roleId = source.roleId ?? source.role?.id;
        const createRes = await fetch(`${API_URL}/api/business-flows/${flowId}/nodes`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            type: 'PROCESS',
            label: '新規処理',
            positionX: midX,
            positionY: midY,
            ...(roleId ? { roleId } : {}),
          }),
        });
        if (!createRes.ok) throw new Error('Failed to create node');
        const created = await createRes.json();
        newNodeId = created?.id;
        if (!newNodeId) throw new Error('Created node has no id');

        // 2) 元のエッジを「source → 新ノード」へ付け替える（削除して作り直さない）。
        //    エッジ id を保つので、前半の矢印にラベル・条件・運ぶ情報種別・線の形・
        //    紐づく API・添付がそのまま残る（以前は元エッジを削除して全て失っていた）。
        const patchRes = await fetch(`${API_URL}/api/business-flows/${flowId}/edges/${edgeId}`, {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            sourceNodeId: source.id,
            targetNodeId: newNodeId,
            // 相手が変わるので接続辺は自動に戻す。
            sourceHandle: null,
            targetHandle: null,
          }),
        });
        if (!patchRes.ok) throw new Error('Failed to retarget original edge');
        retargeted = true;

        // 3) 新ノード → target を接続（接続辺は自動）
        const e2 = await fetch(`${API_URL}/api/business-flows/${flowId}/edges`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            sourceNodeId: newNodeId,
            targetNodeId: target.id,
          }),
        });
        if (!e2.ok) throw new Error('Failed to connect new node to target');
      } catch (err) {
        console.error('Failed to insert node on edge:', err);
        // 巻き戻し: 付け替え済みなら元の接続へ戻し、作成済みの新ノードを消す
        // （孤立した「新規処理」ノードを残さない）。巻き戻し自体の失敗は握りつぶす。
        try {
          if (retargeted) {
            await fetch(`${API_URL}/api/business-flows/${flowId}/edges/${edgeId}`, {
              method: 'PATCH',
              headers,
              body: JSON.stringify({
                sourceNodeId: edge.sourceNodeId,
                targetNodeId: edge.targetNodeId,
                sourceHandle: edge.sourceHandle ?? null,
                targetHandle: edge.targetHandle ?? null,
              }),
            });
          }
          if (newNodeId) {
            await fetch(`${API_URL}/api/business-flows/${flowId}/nodes/${newNodeId}`, {
              method: 'DELETE',
              headers,
            });
          }
        } catch (rollbackErr) {
          console.error('Failed to roll back node insertion:', rollbackErr);
        }
        notifySaveError('ノードの挿入に失敗しました');
        await fetchFlowData(flowId, true);
        return;
      }

      // 4) order の振り直し（整数）。位置一括更新 API で 1 リクエストにまとめる。
      //    order は整形時のタイブレークにしか使わないため、失敗しても挿入自体は成立させる。
      try {
        const positions = [
          { id: newNodeId, positionX: midX, positionY: midY, order: orderPlan.newOrder },
          ...orderPlan.shifts.flatMap((sh) => {
            const n = flowData.nodes.find((x) => x.id === sh.id);
            return n
              ? [{ id: n.id, positionX: n.positionX ?? 0, positionY: n.positionY ?? 0, order: sh.order }]
              : [];
          }),
        ];
        const orderRes = await fetch(`${API_URL}/api/business-flows/${flowId}/nodes/positions`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ positions }),
        });
        if (!orderRes.ok) throw new Error('Failed to renumber node order');
      } catch (err) {
        console.error('Failed to renumber node order after insert:', err);
      }

      // 再取得（新ノード・繋ぎ替え後のエッジを反映）
      fetchFlowData(flowId);
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError],
  );

  // スイムレーン（ロール）の手動リサイズ後の高さを永続化する。
  // PUT /api/business-flows/:flowId { laneHeights } に既存の laneHeights をマージして送る。
  // ノード位置を保ったまま反映するため、ローカル state も楽観更新する。
  const handleUpdateLaneHeight = useCallback(
    async (roleId: string, height: number) => {
      if (!flowData) return;
      const nextLaneHeights = { ...(flowData.laneHeights ?? {}), [roleId]: height };
      // 楽観更新（再取得で fitView がリセットされ位置が飛ぶのを防ぐ）
      setFlowData((prev) => (prev ? { ...prev, laneHeights: nextLaneHeights } : prev));
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}`, {
          method: 'PUT',
          headers,
          body: JSON.stringify({ laneHeights: nextLaneHeights }),
        });
        if (!res.ok) throw new Error('Failed to update lane height');
      } catch (err) {
        console.error('Failed to update lane height:', err);
        notifySaveError('レーン幅の保存に失敗しました');
        await fetchFlowData(flowData.id, true);
      }
    },
    [flowData, getHeaders, fetchFlowData, notifySaveError],
  );

  // 詳細（子）フローを開く / 作成する（右クリックメニュー）。
  // childFlowId があればそのまま、無ければ child-flow を作成してから router.push で遷移する。
  // 必ず URL ごと移る: 画面の中だけ差し替えると、個別定義・CRUOA タブが親フローを編集してしまう。
  const handleNodeDrillDown = useCallback(
    async (nodeId: string) => {
      const node = flowData?.nodes.find((n) => n.id === nodeId);
      if (node?.childFlowId) {
        router.push(`/dashboard/projects/${projectId}/flows/${node.childFlowId}`);
        return;
      }
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/nodes/${nodeId}/child-flow`, {
          method: 'POST',
          headers,
          body: JSON.stringify({}),
        });
        if (!res.ok) throw new Error('Failed to create child flow');
        const data = await res.json();
        const childId = data?.childFlow?.id;
        if (!childId) throw new Error('Created child flow has no id');
        router.push(`/dashboard/projects/${projectId}/flows/${childId}`);
      } catch (err) {
        console.error('Failed to open child flow:', err);
        notifySaveError('詳細フローを作成できませんでした', RETRY);
      }
    },
    [flowData, projectId, router, getHeaders, notifySaveError]
  );

  // ===========================================
  // クロスフロー入出力リンク（ノード単位）
  // ===========================================
  const handleFetchNodeLinks = useCallback(
    async (nodeId: string): Promise<NodeLinksResult> => {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/business-flows/nodes/${nodeId}/links`, { headers });
      if (!res.ok) throw new Error('Failed to fetch node links');
      const data = await res.json();
      return {
        nodeId: data.nodeId ?? nodeId,
        outgoing: Array.isArray(data.outgoing) ? data.outgoing : [],
        incoming: Array.isArray(data.incoming) ? data.incoming : [],
      };
    },
    [getHeaders]
  );

  const handleCreateNodeLink = useCallback(
    async (
      nodeId: string,
      input: { direction: FlowLinkDirection; targetFlowId: string; targetNodeId?: string; label?: string }
    ) => {
      await requestOrNotify(
        '他の業務フローとの連携を追加できませんでした',
        `business-flows/nodes/${nodeId}/links`,
        'POST',
        input,
      );
      // ノードの links 表示（連携バッジ）を反映するため再取得
      if (flowData) fetchFlowData(flowData.id);
    },
    [flowData, fetchFlowData, requestOrNotify]
  );

  const handleDeleteNodeLink = useCallback(
    async (linkId: string) => {
      await requestOrNotify(
        '他の業務フローとの連携を削除できませんでした',
        `business-flows/node-links/${linkId}`,
        'DELETE',
      );
      if (flowData) fetchFlowData(flowData.id);
    },
    [flowData, fetchFlowData, requestOrNotify]
  );

  // 連携先フローのノード一覧（連携先ノード選択用）
  const handleFetchFlowNodes = useCallback(
    async (targetFlowId: string): Promise<Array<{ id: string; label: string }>> => {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/business-flows/${targetFlowId}`, { headers });
      if (!res.ok) return [];
      const data = await res.json();
      const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
      return nodes.map((n: { id: string; label: string }) => ({ id: n.id, label: n.label }));
    },
    [getHeaders]
  );

  // ===========================================
  // ノードINPUT/OUTPUT（情報種別マスタからの多選択）
  // PUT business-flows/:flowId/nodes/:nodeId/information-links で replace-all 保存 → 再取得。
  // ===========================================
  const handleSaveNodeInformationLinks = useCallback(
    async (
      nodeId: string,
      links: Array<{ informationTypeId: string; direction: FlowLinkDirection; order?: number }>
    ) => {
      if (!flowData) return;
      try {
        const headers = getHeaders();
        const res = await fetch(
          `${API_URL}/api/business-flows/${flowData.id}/nodes/${nodeId}/information-links`,
          {
            method: 'PUT',
            headers,
            body: JSON.stringify({ links }),
          }
        );
        if (!res.ok) throw new Error('Failed to save node information links');
        // 種類数/ラベルを反映するため再取得
        fetchFlowData(flowData.id);
      } catch (err) {
        console.error('Failed to save node information links:', err);
        notifySaveError('INPUT / OUTPUT の保存に失敗しました', RETRY);
      }
    },
    [flowData, fetchFlowData, getHeaders, notifySaveError]
  );

  // ノードで使う画面の紐づけを保存。レスポンスで該当ノードだけ差し替える（全体の再取得はしない）。
  const handleSaveNodeScreens = useCallback(
    async (nodeId: string, screens: Array<{ slug: string; label?: string | null }>) => {
      if (!flowData) return;
      try {
        const res = await fetch(
          `${API_URL}/api/business-flows/${flowData.id}/nodes/${nodeId}/screens`,
          { method: 'PUT', headers: getHeaders(), body: JSON.stringify({ screens }) },
        );
        if (!res.ok) throw new Error('Failed to save node screens');
        const saved = await res.json();
        setFlowData((prev) =>
          prev && {
            ...prev,
            nodes: prev.nodes.map((n) => (n.id === nodeId ? { ...n, screens: saved } : n)),
          },
        );
      } catch (err) {
        console.error('Failed to save node screens:', err);
        notifySaveError('画面の紐づけを保存できませんでした');
      }
    },
    [flowData, getHeaders, notifySaveError]
  );

  // 情報種別マスタにその場で新規追加（ノード/矢印パネルから）。作成後に一覧を再取得して各セレクトへ反映。
  const handleCreateInformationType = useCallback(
    async (input: { name: string; category: InformationCategory }) => {
      try {
        const created = await informationTypeApi.create(projectId, input);
        setInformationTypes(await informationTypeApi.list(projectId));
        return created;
      } catch (err) {
        console.error('Failed to create information type:', err);
        notifySaveError('情報種別を追加できませんでした', RETRY);
        return null;
      }
    },
    [projectId, notifySaveError]
  );

  // ===========================================
  // 注釈（付箋・コメント）の追加・更新・削除
  // flowData.nodes/edges とは別系統。POST/PATCH/DELETE /business-flows/:flowId/annotations[/:id]。
  // 成功後は annotations 状態を楽観更新（位置/本文の小刻みな更新で再取得を避けちらつきを防ぐ）。
  // ===========================================
  const handleAddAnnotation = useCallback(
    async (
      kind: FlowAnnotation['kind'],
      init?: { positionX: number; positionY: number; icon?: string }
    ) => {
      if (!flowData) return;
      try {
        const headers = getHeaders();
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/annotations`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            kind,
            text: '',
            positionX: init?.positionX ?? 0,
            positionY: init?.positionY ?? 0,
            // アイコン注釈（kind==='ICON'）のときだけ lucide アイコン名を送る。
            ...(init?.icon ? { icon: init.icon } : {}),
          }),
        });
        if (!res.ok) throw new Error('Failed to create annotation');
        const created = (await res.json()) as FlowAnnotation;
        setAnnotations((prev) => [...prev, created]);
      } catch (err) {
        console.error('Failed to create annotation:', err);
        notifySaveError('注釈を追加できませんでした', RETRY);
      }
    },
    [flowData, getHeaders, notifySaveError]
  );

  const handleUpdateAnnotation = useCallback(
    async (
      id: string,
      patch: {
        text?: string;
        positionX?: number;
        positionY?: number;
        /** マウスリサイズ後の描画幅/高さ（PATCH annotation で永続化）。 */
        width?: number;
        height?: number;
        color?: string | null;
        icon?: string | null;
        /** kind==='SCOPE' の枠線スタイル（点線/実線）。 */
        borderStyle?: 'dashed' | 'solid';
        /** kind==='SCOPE' の背景塗り不透明度（0〜1）。 */
        fillOpacity?: number;
      }
    ) => {
      if (!flowData) return;
      // 楽観更新（ドラッグ移動・本文編集が即座に反映され、再取得のちらつきを避ける）
      setAnnotations((prev) =>
        prev.map((a) => (a.id === id ? { ...a, ...patch } : a))
      );
      try {
        const headers = getHeaders();
        const res = await fetch(
          `${API_URL}/api/business-flows/${flowData.id}/annotations/${id}`,
          {
            method: 'PATCH',
            headers,
            body: JSON.stringify(patch),
          }
        );
        if (!res.ok) throw new Error('Failed to update annotation');
      } catch (err) {
        console.error('Failed to update annotation:', err);
        notifySaveError('注釈の保存に失敗しました');
        // 失敗時はサーバ状態へ戻す
        fetchAnnotations(flowData.id);
      }
    },
    [flowData, getHeaders, fetchAnnotations, notifySaveError]
  );

  const handleDeleteAnnotation = useCallback(
    async (id: string) => {
      if (!flowData) return;
      // 楽観更新（削除を即座に反映）
      setAnnotations((prev) => prev.filter((a) => a.id !== id));
      try {
        const headers = getHeaders();
        const res = await fetch(
          `${API_URL}/api/business-flows/${flowData.id}/annotations/${id}`,
          {
            method: 'DELETE',
            headers,
          }
        );
        if (!res.ok) throw new Error('Failed to delete annotation');
      } catch (err) {
        console.error('Failed to delete annotation:', err);
        notifySaveError('注釈の削除に失敗しました');
        fetchAnnotations(flowData.id);
      }
    },
    [flowData, getHeaders, fetchAnnotations, notifySaveError]
  );

  // ===========================================
  // 表示ロール選択（フローごと localStorage 永続化）
  // ===========================================
  // まだ選んでいないフローは、図で使っていないロールの帯を隠して開く。
  const unusedRoles = () =>
    flowData ? unusedRoleIds({ nodes: flowData.nodes, roles, notes: annotations, laneHeights: flowData.laneHeights }) : [];
  // 決めるのは開いたときだけ（ロールと付箋は flowData より先に読み終えている）。作業の途中で帯が
  // 消えたり、足したばかりのロールが隠れたりしないよう、編集のたびには決め直さない。
  useEffect(() => {
    setHiddenRoleIds(loadHiddenRoleIds(flowId) ?? unusedRoles());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flowId, flowData?.id, roles.length > 0]);

  // 表示対象のロール
  const visibleRoles = useMemo(
    () => visibleRolesOf(roles, hiddenRoleIds, usedRoleIds(flowData?.nodes ?? [])),
    [roles, hiddenRoleIds, flowData?.nodes],
  );

  // 非表示のロールを保存しつつ更新（null は「図で使うロールだけ」に戻す）
  const updateHiddenRoles = (ids: string[] | null) => {
    setHiddenRoleIds(ids ?? unusedRoles());
    saveHiddenRoleIds(flowId, ids);
  };

  // フロー途中でロールを追加（名前 + 人/システム区分）
  // 既存の getHeaders() ベース fetch で POST /api/roles する。
  // - projectId はクエリではなく body に入れる（バックエンド CreateRoleRequestDto.projectId は必須）。
  // - rolesApi.create（@/lib/api）は projectId をクエリに付けるだけで body に載せず、かつ
  //   トークンを 'token' キーで読む（本アプリは 'accessToken'）ため 401/400 になる。使わない。
  // 作成後はロール一覧を再取得する（隠したロール以外は表示されるので、追加したロールもすぐ出る）。
  const handleAddRole = useCallback(
    async (name: string, type: RoleType) => {
      await requestOrNotify('ロールを追加できませんでした', 'roles', 'POST', { projectId, name, type });
      await fetchRoles();
    },
    [projectId, fetchRoles, requestOrNotify]
  );

  // 個別業務定義の「次工程（渡し先ロール）」用にロールをその場で新規作成する。
  // POST /api/roles { projectId, name, type:'HUMAN' } → 一覧再取得 → 作成名を返す。
  const handleCreateDefinitionRole = useCallback(
    async (name: string): Promise<string | null> => {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/roles`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ projectId, name, type: 'HUMAN' }),
      });
      if (!res.ok) throw new Error(await responseMessage(res, 'ロールの作成に失敗しました'));
      const created = (await res.json()) as Role;
      await fetchRoles();
      return created.name;
    },
    [projectId, fetchRoles, getHeaders]
  );

  // ロール更新（名前 / 人・システム・その他 区分 / SYSTEM のとき system 紐づけ / 色）
  // PATCH /api/roles/:id に patch をそのまま送る → 成功後 fetchRoles で一覧更新。
  const handleUpdateRole = useCallback(
    async (
      roleId: string,
      patch: { name?: string; type?: RoleType; systemId?: string | null; color?: string }
    ) => {
      await requestOrNotify('ロールを保存できませんでした', `roles/${roleId}`, 'PATCH', patch);
      await fetchRoles();
    },
    [fetchRoles, requestOrNotify]
  );

  // ロール削除。DELETE /api/roles/:id → 成功後 fetchRoles で一覧更新。
  const handleDeleteRole = useCallback(
    async (roleId: string) => {
      // 誤クリックでレーンが消えないよう確認。担当ノードは削除されず「未割当」に戻る（FlowNode.role は SetNull）。
      const role = roles.find((r) => r.id === roleId);
      const assigned = (flowData?.nodes ?? []).filter(
        (n) => (n.roleId ?? n.role?.id ?? null) === roleId
      ).length;
      const msg = assigned > 0
        ? `ロール「${role?.name ?? ''}」を削除しますか？\nこのレーンの ${assigned} 件のノードは「未割当」に戻ります（ノード自体は消えません）。`
        : `ロール「${role?.name ?? ''}」を削除しますか？`;
      if (typeof window !== 'undefined' && !window.confirm(msg)) return;
      await requestOrNotify('ロールを削除できませんでした', `roles/${roleId}`, 'DELETE');
      await fetchRoles();
      // サーバ側は FlowNode.role を SetNull する。ローカルの flowData も読み直して、
      // ノードが削除済み roleId を持ち続けないようにする（以後の Undo スナップショットに
      // 存在しないロール参照が入り、restore が FK 違反で失敗するのを防ぐ）。
      if (flowData) await fetchFlowData(flowData.id, true);
    },
    [fetchRoles, fetchFlowData, getHeaders, roles, flowData]
  );

  // ロールのチェック切替
  const toggleRole = useCallback(
    (roleId: string, checked: boolean) => {
      if (checked) {
        updateHiddenRoles(hiddenRoleIds.filter((id) => id !== roleId));
        return;
      }

      // 外す場合：このフロー内で当該ロールに割り当てられたノードがあるか確認
      const affected = (flowData?.nodes ?? []).filter((n) => n.roleId === roleId);
      if (affected.length === 0) {
        updateHiddenRoles([...hiddenRoleIds, roleId]);
        return;
      }

      // 再割当先候補（外そうとしているロール以外）
      const otherRoles = roles.filter((r) => r.id !== roleId);
      const defaultTarget = otherRoles[0]?.id ?? '';
      setReassign({
        roleId,
        nodes: affected.map((n) => ({
          id: n.id,
          label: n.label,
          targetRoleId: defaultTarget,
        })),
      });
    },
    [hiddenRoleIds, roles, flowData, updateHiddenRoles]
  );

  // 再割当ダイアログの確定：各ノードの roleId を更新 → 再取得 → チェックを外す
  const handleReassignConfirm = useCallback(async () => {
    if (!reassign || !flowData) return;
    setReassignBusy(true);
    try {
      const headers = getHeaders();
      for (const node of reassign.nodes) {
        if (!node.targetRoleId || node.targetRoleId === reassign.roleId) continue;
        const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/nodes/${node.id}`, {
          method: 'PUT',
          headers,
          // ロールだけ変えるとノードは元のレーンの場所に残るため、新しいレーンの中の座標も送る。
          body: JSON.stringify({
            roleId: node.targetRoleId,
            ...(lanePositionRef.current?.(node.id, node.targetRoleId) ?? {}),
          }),
        });
        if (!res.ok) throw new Error('Failed to reassign node role');
      }

      const removedRoleId = reassign.roleId;
      setReassign(null);
      // 当該ロールのチェックを外す
      updateHiddenRoles([...hiddenRoleIds, removedRoleId]);
      // 再取得（再割当の反映）
      fetchFlowData(flowData.id);
    } catch (err) {
      console.error('Failed to reassign nodes:', err);
      setReassign(null);
      notifySaveError('ノードの再割当に失敗しました', '途中まで変更された可能性があります。図を確認してください。');
      await fetchFlowData(flowData.id, true);
    } finally {
      setReassignBusy(false);
    }
  }, [reassign, flowData, getHeaders, hiddenRoleIds, updateHiddenRoles, fetchFlowData, notifySaveError]);

  // ===========================================
  // Mermaid から生成（import）
  // ===========================================
  const handleMermaidImport = useCallback(async () => {
    if (!flowData || !mermaidImportText.trim()) return;
    setMermaidImporting(true);
    setMermaidImportError(null);
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/business-flows/${flowData.id}/import-mermaid`, {
        method: 'POST',
        headers,
        body: JSON.stringify(
          mermaidImportMode === 'text'
            ? { description: mermaidImportText }
            : { mermaid: mermaidImportText },
        ),
      });
      if (!res.ok) {
        let msg = 'Mermaidの取り込みに失敗しました';
        try {
          const body = await res.json();
          if (body?.message) msg = Array.isArray(body.message) ? body.message.join(', ') : body.message;
        } catch {
          /* noop */
        }
        throw new Error(msg);
      }
      setShowMermaidImport(false);
      setMermaidImportText('');
      fetchFlowData(flowData.id);
    } catch (err) {
      setMermaidImportError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setMermaidImporting(false);
    }
  }, [flowData, mermaidImportText, mermaidImportMode, getHeaders, fetchFlowData]);

  // ===========================================
  // Undo/Redo（スナップショット型）
  //  - flowData の変化を捕捉してスタックへ push（debounce, restore 由来は除外）
  //  - localStorage `flow-undo-<flowId>` で状態を、DB /snapshots で履歴を保持
  //  - undo/redo は PUT /restore → fetchFlowData(silent) で適用
  // ===========================================
  const refetchSilent = useCallback(
    (id: string) => fetchFlowData(id, true),
    [fetchFlowData],
  );
  // Undo/Redo は「今表示しているフロー」を対象にする。子フローへドリルダウン中は
  // flowData.id がルートの params.flowId と異なる（router は変えず flowData だけ差し替える）ため、
  // ルート固定だと ⌘Z で親フローに飛んでしまう。表示中フロー id を渡してフローごとに履歴を持つ。
  const undoFlowId = flowData?.id ?? flowId;

  // 画像Undo（op-log）は SwimlaneCanvas 内の useImageOpLog が保持する。ここでは命令的ハンドルと
  // 操作可否だけを受け取り、フローのスナップショット Undo と ⌘Z を seq で統合する。
  const imageUndoApiRef = useRef<ImageUndoApi | null>(null);
  const [imgCanUndo, setImgCanUndo] = useState(false);
  const [imgCanRedo, setImgCanRedo] = useState(false);
  const handleImageUndoState = useCallback((s: { canUndo: boolean; canRedo: boolean }) => {
    setImgCanUndo(s.canUndo);
    setImgCanRedo(s.canRedo);
  }, []);

  // Undo/Redo の復元失敗を知らせる（履歴位置は進めないので、もう一度押せば同じ 1 手を再試行できる）。
  const handleRestoreError = useCallback(() => {
    toast({
      variant: 'destructive',
      title: '元に戻す／やり直しに失敗しました',
      description: '図は変更されていません。もう一度お試しください。',
    });
  }, [toast]);

  const {
    canUndo: flowCanUndo,
    canRedo: flowCanRedo,
    undo: flowUndo,
    redo: flowRedo,
    peekUndoSeq: flowPeekUndo,
    peekRedoSeq: flowPeekRedo,
  } = useFlowUndoRedo({
    flowId: undoFlowId,
    flowData,
    getHeaders,
    refetch: refetchSilent,
    onRestoreError: handleRestoreError,
  });

  // ⌘Z ルーター: フロー履歴と画像 op-log のうち「直近の操作」を seq で選んで取り消す/やり直す。
  // seq が大きいほど新しい。undo は大きい seq から、redo は（mirror として）小さい seq から戻す。
  // 一方が端（null）なら他方へ振る。両方端なら no-op。
  const combinedUndo = useCallback(() => {
    const img = imageUndoApiRef.current;
    const imgSeq = img ? img.peekUndoSeq() : null;
    const flowSeq = flowPeekUndo();
    if (imgSeq === null && flowSeq === null) return;
    if (flowSeq === null || (imgSeq !== null && imgSeq > flowSeq)) img?.undo();
    else flowUndo();
  }, [flowUndo, flowPeekUndo]);
  const combinedRedo = useCallback(() => {
    const img = imageUndoApiRef.current;
    const imgSeq = img ? img.peekRedoSeq() : null;
    const flowSeq = flowPeekRedo();
    if (imgSeq === null && flowSeq === null) return;
    if (flowSeq === null || (imgSeq !== null && imgSeq < flowSeq)) img?.redo();
    else flowRedo();
  }, [flowRedo, flowPeekRedo]);

  const canUndo = flowCanUndo || imgCanUndo;
  const canRedo = flowCanRedo || imgCanRedo;
  const undo = combinedUndo;
  const redo = combinedRedo;

  // ⌘Z=Undo / ⌘⇧Z（＋⌘Y）=Redo の専用キーバインド。
  // 共有の useKeyboardShortcuts は mod 系を「入力中でも常に発火」させる仕様（mod+s/i 用）のため、
  // 「INPUT/TEXTAREA/select/contentEditable フォーカス中は無視」を満たすべく window keydown を直接張る。
  // フロー図タブがアクティブな時のみ有効。最新の undo/redo/activeTab を ref 経由で参照する。
  const undoRef = useRef(undo);
  const redoRef = useRef(redo);
  const activeTabRef = useRef(activeTab);
  undoRef.current = undo;
  redoRef.current = redo;
  activeTabRef.current = activeTab;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      if (activeTabRef.current !== 'flow') return;
      // 入力フォーカス中は無視（テキスト編集の Undo を奪わない）
      const t = e.target;
      if (t instanceof HTMLElement) {
        const tag = t.tagName.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable) {
          return;
        }
      }
      // ⌘⇧Z または ⌘Y = Redo、⌘Z = Undo
      const isRedo = (key === 'z' && e.shiftKey) || key === 'y';
      e.preventDefault();
      if (isRedo) redoRef.current();
      else if (key === 'z') undoRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // キーボードショートカット
  // ⌘/Ctrl+S … ブラウザ保存を抑止しつつ Mermaid出力（フローはノード編集時に自動保存される）
  // ⌘/Ctrl+I … mermaidから生成、Shift+/（?） … 操作方法
  useKeyboardShortcuts([
    {
      combo: 'shift+/',
      handler: () => setHowToOpen(true),
    },
    {
      combo: 'mod+s',
      whenTyping: true,
      handler: () => {
        if (flowData) fetchMermaid();
      },
    },
    {
      combo: 'mod+i',
      whenTyping: true,
      handler: () => {
        setMermaidImportError(null);
        setShowMermaidImport(true);
      },
    },
  ]);

  // ロール選択モーダルは Esc で閉じる。閉じたら検索クエリもリセット。
  useEffect(() => {
    if (!showRolePanel) {
      setRoleQuery('');
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowRolePanel(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showRolePanel]);

  // Mermaidプレビュー用のレンダリング
  const [mermaidSvg, setMermaidSvg] = useState<string | null>(null);

  const renderMermaid = useCallback(async () => {
    if (!mermaidCode) return;
    try {
      const { svg } = await mermaid.render('mermaid-preview', mermaidCode);
      setMermaidSvg(svg);
    } catch (err) {
      console.error('Failed to render mermaid:', err);
      setMermaidSvg(null);
    }
  }, [mermaidCode]);

  useEffect(() => {
    if (showMermaid && mermaidCode) {
      renderMermaid();
    }
  }, [showMermaid, mermaidCode, renderMermaid]);

  // 初回ロード時のみ全画面スピナー。再取得中（flowData あり）はキャンバスを差し替えず
  // マウントしたままにする（ノード移動・複数選択移動・範囲選択・整形等で全画面/選択が解除されないように）。
  if (loading && !flowData) {
    return (
      <div className="flex items-center justify-center h-[600px]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4">
        <Link href={`/dashboard/projects/${projectId}/flows`}>
          <Button variant="ghost" className="text-gray-600">
            <ArrowLeft className="w-4 h-4 mr-2" />
            フロー一覧に戻る
          </Button>
        </Link>
        <Card className="bg-white border-red-200">
          <CardContent className="py-8 text-center">
            <p className="text-red-600">{error}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!flowData) {
    return (
      <div className="space-y-4">
        <Link href={`/dashboard/projects/${projectId}/flows`}>
          <Button variant="ghost" className="text-gray-600">
            <ArrowLeft className="w-4 h-4 mr-2" />
            フロー一覧に戻る
          </Button>
        </Link>
        <Card className="bg-white border-gray-200">
          <CardContent className="py-8 text-center">
            <p className="text-gray-500">フローが見つかりません</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const assigneeNames = (flowData.assignees ?? [])
    .map((a) => a.name || stakeholderById.get(a.stakeholderId)?.name || '（不明）')
    .join('、');

  return (
    <CanvasPage
      backHref={`/dashboard/projects/${projectId}/flows`}
      backLabel="フロー一覧"
      title={
        <>
          {flowData.kind && (
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold ${
                flowData.kind === 'TOBE' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'
              }`}
            >
              {flowData.kind}
            </span>
          )}
          {flowData.confidence === 'HYPOTHESIS' && (
            <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-700">仮説</span>
          )}
          {/* 詳細フロー（parentId あり）なら、題名の前の親フロー名で戻れる */}
          {flowData.parentId && (
            <>
              <Link
                href={`/dashboard/projects/${projectId}/flows/${flowData.parentId}`}
                title="親フローへ戻る"
                className="min-w-0 max-w-28 truncate font-medium text-blue-700 hover:underline"
              >
                {flowData.breadcrumbs.find((c) => c.id === flowData.parentId)?.name ?? '親フロー'}
              </Link>
              <span className="text-gray-400">/</span>
            </>
          )}
          <span className="min-w-0 max-w-44 flex-1 truncate 2xl:max-w-80" title={flowData.name}>
            {flowData.name}
          </span>
        </>
      }
      help="役割（ロール）ごとのスイムレーン上で処理を並べ、矢印でつなぐ図です。ノードのドラッグでロール移動・並び替えができ、右クリックのメニューから子フロー（詳細フロー）を作ったり開いたりできます。"
      tabs={
        <div className={SEGMENTED} role="tablist">
          {([
            { key: 'flow', label: 'フロー図' },
            { key: 'definition', label: '個別定義' },
            { key: 'cruoa', label: '情報の地図' },
          ] as const).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={activeTab === t.key}
              onClick={() => setActiveTab(t.key)}
              className={segmentClass(activeTab === t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>
      }
      actions={
        <>
          {/* このフローの担当者（FlowStakeholder の多対多） */}
          <HeaderMenuAction
            label="担当者"
            hint={assigneeNames || '未割当'}
            icon={UserCheck}
            disabled={!canEdit || stakeholders.length === 0 || assigneeSaving}
            onSelect={() => {
              setAssigneePickerPos({ top: 52, left: Math.max(8, window.innerWidth - 260) });
              setAssigneePickerOpen(true);
            }}
          />
          {assigneeError && <span className="text-[11px] text-red-600">{assigneeError}</span>}
          {/* ポップオーバは portal + fixed でヘッダーの overflow クリップを回避 */}
          {canEdit &&
            assigneePickerOpen &&
            stakeholders.length > 0 &&
            assigneePickerPos &&
            createPortal(
              <>
                <button
                  type="button"
                  aria-label="閉じる"
                  onClick={() => setAssigneePickerOpen(false)}
                  className="fixed inset-0 z-40 cursor-default"
                />
                <div
                  style={{
                    position: 'fixed',
                    top: assigneePickerPos.top,
                    left: assigneePickerPos.left,
                  }}
                  className="z-50 max-h-56 w-60 overflow-y-auto rounded-md border border-gray-200 bg-white p-1 shadow-lg"
                >
                  {stakeholders.map((s) => {
                    const checked = (flowData.assignees ?? []).some(
                      (a) => a.stakeholderId === s.id,
                    );
                    return (
                      <label
                        key={s.id}
                        className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-gray-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={assigneeSaving}
                          onChange={() => toggleAssignee(s.id)}
                          className="h-3.5 w-3.5"
                        />
                        <span className="flex-1 text-gray-800">{s.name}</span>
                        {s.role && (
                          <span className="rounded bg-gray-100 px-1 text-[10px] text-gray-500">
                            {s.role}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </>,
              document.body,
            )}
          <HowToPanel
            title="業務フロー編集の使い方"
            open={howToOpen}
            onOpenChange={setHowToOpen}
            steps={[
              'ノードをドラッグすると、自由に置けます。別のロール（スイムレーン）へ落とすと、担当のロールが変わります。',
              'ノードの4辺の丸から別のノードへドラッグすると、矢印を引けます。矢印の「＋」で、途中に工程を挿入できます。',
              'ノードをクリックすると、右のパネルで名前・種別を編集できます。右クリックで、追加・削除のメニューが開きます。',
              '配置が乱れたら「整形」で自動整列します。「縦 / 横」で図の向きを切り替えられます。レーンの境界をドラッグすると高さが変わります。',
              '「追加」から、メモ（付箋）・コメント・スコープの囲み・アイコンを図に置けます。',
              'ノードを選んで「画面を紐づける」で、使う画面を何枚でも選べます。「画面を表示」で工程の横に画像が並び、画像を押すと全画面で見られます。',
              '「AIで生成」で、業務の説明文や Mermaid 記法からフローを一括で作れます。',
              '「…」から、表示するロールの絞り込み、共有、画像（PNG）や Mermaid での書き出しができます。',
              '子フローへは、ノードの右クリックメニューの「詳細フローを開く」で移動します。戻るときは、題名の前の親フロー名を押します。',
            ]}
            shortcuts={[
              { keys: '⌘/Ctrl+S', desc: 'Mermaid出力を開く（自動保存のため上書き保存は不要）' },
              { keys: '⌘/Ctrl+I', desc: 'AIで生成ダイアログを開く' },
              { keys: 'Shift+/（?）', desc: 'この操作方法を開く' },
            ]}
          />
          <ManualButton feature="flows" />
          {/* この業務フロー単体の JSON 入出力（entity-json：nodes/edges/定義/注釈/infoリンク丸ごと） */}
          <ExportImportButton
            label="業務フロー"
            fileBaseName={`flow-${flowData.name ?? flowData.id}`}
            size="sm"
            canEdit={canEdit}
            withModeChoice={false}
            importHint="選択した JSON の内容で、この業務フローの工程・矢印・業務定義・注釈・情報リンクを置き換えます。このフローから書き出した JSON なら、残っている工程と矢印は同じものとして更新されるため、GAP・CRUD・インターフェース定義などの紐づけは保たれます。JSON に無い工程と矢印は、紐づけごと削除されます。"
            getExport={() => entityJsonIo.exportFlow(flowData.id)}
            onImport={(parsed) =>
              entityJsonIo.importFlow(flowData.id, parsed as EntityBundle)
            }
            onDone={() => fetchFlowData(flowData.id)}
          />
          {/* 共有リンク（閲覧URL）。画像出力と違い拡大しても劣化しない */}
          <ShareLinkDialog
            projectId={projectId}
            kind="FLOW"
            targetId={flowData.id}
            viewerPath="/share/flow"
            canEdit={canEdit}
          />
          {activeTab === 'flow' && (
            <>
              {canEdit && (
                <Button
                  size="sm"
                  onClick={() => {
                    setMermaidImportError(null);
                    setShowMermaidImport(true);
                  }}
                  className="h-8 bg-blue-600 px-2.5 text-xs hover:bg-blue-700"
                >
                  <Wand2 className="mr-1 h-4 w-4" />
                  AIで生成
                </Button>
              )}
              <HeaderMenuAction
                label="表示するロール"
                hint={roles.length > 0 ? `${visibleRoles.length} / ${roles.length} を表示中` : undefined}
                icon={Users}
                onSelect={() => setShowRolePanel(true)}
              />
              <HeaderMenuAction label="紐づけ画像を表示" icon={ImageIcon} onSelect={() => setGalleryOpen(true)} />
              <HeaderMenuAction label="Mermaid出力" icon={FileCode} onSelect={fetchMermaid} order={22} />
            </>
          )}
        </>
      }
    >
      {showRolePanel && (
        <div
          className="fixed inset-0 z-[70] flex items-start justify-center bg-black/30 p-4 pt-[10vh]"
          onMouseDown={() => setShowRolePanel(false)}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="表示するロールを選択"
          >
            {/* ヘッダー */}
            <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-gray-800">
                <Users className="h-4 w-4 text-gray-500" />
                表示するロール
                <HelpTooltip text="ロールはスイムレーン（担当者・部署）です。最初は、この図で使っているロールだけを出します。チェックを付けると帯が出て、外すと隠れます（工程が入っているロールを外すときは、工程の移し先を選びます）。この選択は、このブラウザだけに残ります。" />
              </div>
              <button
                type="button"
                onClick={() => setShowRolePanel(false)}
                className="text-gray-400 hover:text-gray-600"
                aria-label="閉じる"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {/* 検索 */}
            <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-2.5">
              <Search className="h-4 w-4 shrink-0 text-gray-400" />
              <input
                value={roleQuery}
                onChange={(e) => setRoleQuery(e.target.value)}
                placeholder="ロール名で検索"
                autoFocus
                className="w-full bg-transparent text-sm text-gray-900 outline-none placeholder:text-gray-400"
              />
              {roleQuery && (
                <button
                  type="button"
                  onClick={() => setRoleQuery('')}
                  aria-label="検索をクリア"
                >
                  <X className="h-3.5 w-3.5 text-gray-400 hover:text-gray-600" />
                </button>
              )}
            </div>
            {/* ロール一覧 */}
            <div className="max-h-[50vh] overflow-y-auto p-2">
              {roles.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-gray-400">
                  ロールがありません
                </p>
              ) : (
                (() => {
                  const q = roleQuery.trim().toLowerCase();
                  const list = q
                    ? roles.filter((r) =>
                        r.name.toLowerCase().includes(q),
                      )
                    : roles;
                  if (list.length === 0) {
                    return (
                      <p className="px-2 py-6 text-center text-xs text-gray-400">
                        「{roleQuery}」に一致するロールがありません
                      </p>
                    );
                  }
                  return list.map((r) => {
                    const checked = visibleRoles.includes(r);
                    const typeLabel =
                      r.type === 'SYSTEM'
                        ? 'システム'
                        : r.type === 'HUMAN'
                          ? '人'
                          : 'その他';
                    return (
                      <label
                        key={r.id}
                        className="flex cursor-pointer items-center gap-2.5 rounded px-2 py-2 hover:bg-gray-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            // 割り当てノードのあるロールを外す → 再割当ダイアログを見せるため
                            // このモーダルは閉じる（ダイアログと重ならないように）。
                            if (!e.target.checked) {
                              const hasNodes = (
                                flowData?.nodes ?? []
                              ).some((n) => n.roleId === r.id);
                              if (hasNodes) setShowRolePanel(false);
                            }
                            toggleRole(r.id, e.target.checked);
                          }}
                          className="rounded border-gray-300"
                        />
                        <span
                          className="inline-block h-3.5 w-3.5 shrink-0 rounded-sm"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-gray-800">
                          {r.name}
                        </span>
                        <span className="shrink-0 text-[10px] text-gray-400">
                          {typeLabel}
                        </span>
                      </label>
                    );
                  });
                })()
              )}
            </div>
            {/* フッター */}
            <div className="flex items-center justify-between gap-2 border-t border-gray-100 px-4 py-3">
              <span className="text-xs text-gray-400">
                {visibleRoles.length}/{roles.length} 表示中
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className="text-xs text-blue-600 hover:underline"
                  onClick={() => updateHiddenRoles(null)}
                >
                  図で使うロールだけ
                </button>
                <button
                  type="button"
                  className="text-xs text-blue-600 hover:underline"
                  onClick={() => updateHiddenRoles([])}
                >
                  すべて表示
                </button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowRolePanel(false)}
                >
                  閉じる
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {galleryOpen && flowData && (
        <FlowAttachmentsGallery
          projectId={projectId}
          nodes={flowData.nodes
            .filter((n) => n.type !== 'lane')
            .map((n) => ({ id: n.id, label: n.label }))}
          edges={flowData.edges.map((e) => ({ id: e.id, label: e.label ?? '' }))}
          onClose={() => setGalleryOpen(false)}
        />
      )}

      {/* フロービューアー（フロー図タブ） */}
      <div className={`h-full ${activeTab === 'flow' ? '' : 'hidden'}`}>
        <RoleOrderDialog
          projectId={projectId}
          roles={roles}
          open={roleOrderOpen}
          onOpenChange={setRoleOrderOpen}
          onReordered={async () => {
            // 並び替え保存後、取得し直した「新ロール順」でその場で整形し、ノードを新レーンへ追従させる。
            // SwimlaneCanvas の tidyLayout と同条件で computeFlowLayout を回す。state 反映の
            // タイミングに依存しないよう、fetchRoles の戻り値の新ロールを直接使う。
            const newRoles = await fetchRoles();
            if (!newRoles || !flowData) return;
            const orientation =
              typeof window !== 'undefined' &&
              window.localStorage.getItem('flow-orientation-' + flowData.id) === 'vertical'
                ? 'vertical'
                : 'horizontal';
            const laneRoles = newRoles.map((r) => ({
              id: r.id,
              name: r.name,
              color: r.color,
              laneHeight: (r as { laneHeight?: number }).laneHeight,
            }));
            const inputNodes = flowData.nodes.map((n) => ({
              id: n.id,
              type: n.type,
              roleId: n.roleId ?? n.role?.id ?? null,
              order: n.order,
              width: typeof n.width === 'number' && n.width > 0 ? n.width : undefined,
              height: typeof n.height === 'number' && n.height > 0 ? n.height : undefined,
            }));
            const inputEdges = flowData.edges.map((e) => ({
              id: e.id,
              source: e.sourceNodeId,
              target: e.targetNodeId,
            }));
            const layout = computeFlowLayout(inputNodes, inputEdges, laneRoles, {
              orientation,
              laneHeightOverrides: flowData.laneHeights ?? {},
            });
            // roleId は送らない（並び替えはノードのロールを変えない。整形と同じ規約）。
            const positions = layoutToPositionPatches(layout.nodes, flowData.nodes);
            await handleTidyNodes(positions, edgesToAutoHandles(flowData.edges));
          }}
        />
        <SwimlaneCanvas
          flowData={flowData}
          roles={roles}
          hiddenRoleIds={hiddenRoleIds}
          onOpenRoleVisibility={() => setShowRolePanel(true)}
          projectId={projectId}
          nodeImages={nodeImages}
          onImageUndoStateChange={handleImageUndoState}
          imageUndoApiRef={imageUndoApiRef}
          lanePositionRef={lanePositionRef}
          onInspectorClose={ro(() => void fetchFlowData(flowData.id, true))}
          otherFlows={otherFlows}
          informationTypes={informationTypes}
          onSaveNodeInformationLinks={ro(handleSaveNodeInformationLinks)}
          onSaveNodeScreens={ro(handleSaveNodeScreens)}
          onCreateInformationType={ro(handleCreateInformationType)}
          onUpdateFlow={ro(handleFlowUpdate)}
          onCreateNode={ro(handleNodeCreate)}
          onConnectNodes={ro(handleEdgeCreate)}
          onCreateConnectedNode={ro(handleCreateConnectedNode)}
          onDeleteNode={ro(handleNodeDelete)}
          onDeleteEdge={ro(handleEdgeDelete)}
          onReconnectEdge={ro(handleReconnectEdge)}
          onUpdateEdgeLabel={ro(handleEdgeLabelUpdate)}
          onUpdateEdge={ro(handleEdgeUpdate)}
          onInsertNodeOnEdge={ro(handleInsertNodeOnEdge)}
          onChangeNodeRole={ro(handleNodeRoleUpdate)}
          onUpdateNode={ro(handleNodeUpdate)}
          onUpdateLaneHeight={ro(handleUpdateLaneHeight)}
          onTidyNodes={ro(handleTidyNodes)}
          onUndo={ro(undo)}
          onRedo={ro(redo)}
          canUndo={canEdit && canUndo}
          canRedo={canEdit && canRedo}
          onCreateChildFlow={ro(handleNodeDrillDown)}
          onNodeDoubleClick={handleNodeDrillDown}
          onFetchNodeLinks={handleFetchNodeLinks}
          onCreateNodeLink={ro(handleCreateNodeLink)}
          onDeleteNodeLink={ro(handleDeleteNodeLink)}
          onFetchFlowNodes={handleFetchFlowNodes}
          onAddRole={ro(handleAddRole)}
          onUpdateRole={ro(handleUpdateRole)}
          onDeleteRole={ro(handleDeleteRole)}
          systems={systems}
          annotations={annotations}
          onAddAnnotation={ro(handleAddAnnotation)}
          onUpdateAnnotation={ro(handleUpdateAnnotation)}
          onDeleteAnnotation={ro(handleDeleteAnnotation)}
          apiEndpoints={apiEndpoints}
          onSaveEdgeApiLinks={ro(handleSaveEdgeApiLinks)}
          onOpenRoleOrder={ro(() => setRoleOrderOpen(true))}
        />
      </div>

      {/* 個別定義タブ（このフロー1本分の業務定義を編集） */}
      {activeTab === 'definition' && (
        <div className="h-full space-y-3 overflow-y-auto p-4 lg:p-6">
          <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
            <ClipboardList className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
            <p className="text-sm text-blue-800">
              この業務フロー1本分の業務定義（目的・担当・関係者・INPUT・トリガー・DO手順・OUTPUT・次工程・例外処理・頻度・システム・暗黙知）を整理します。
              ここで保存した内容は「業務定義シート（全フロー一覧）」にも反映されます。
            </p>
          </div>
          <EditGate dim={false}>
          <FlowDefinitionPanel
            key={flowData.id}
            flowId={flowData.id}
            canEdit={canEdit}
            projectId={projectId}
            roles={roles}
            nodes={flowData?.nodes ?? []}
            edges={flowData?.edges ?? []}
            informationTypes={informationTypes}
            onCreatedInformationType={(created) =>
              setInformationTypes((prev) =>
                prev.some((it) => it.id === created.id) ? prev : [...prev, created]
              )
            }
            onCreateRole={handleCreateDefinitionRole}
          />
          </EditGate>
        </div>
      )}

      {/* 情報の地図(CRUOA)タブ */}
      {activeTab === 'cruoa' && (
        <div className="h-full space-y-3 overflow-y-auto p-4 lg:p-6">
          <div className="flex items-start gap-2 rounded-lg border border-violet-200 bg-violet-50 p-3">
            <Grid3x3 className="mt-0.5 h-5 w-5 shrink-0 text-violet-600" />
            <p className="text-sm text-violet-800">
              情報がどう流れるかを可視化します。行=情報項目、列=ロール、各セルに
              C=作成 / R=参照 / U=更新 / O=出力 / A=承認 を付与し、二重管理（複数ロールが C/U）・属人化（作成者1名）を発見します。
            </p>
          </div>
          <CruoaMatrix key={flowData.id} flowId={flowData.id} roles={roles} />
        </div>
      )}

      {/* Mermaidモーダル（プレビュー機能付き） */}
      {showMermaid && mermaidCode && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg shadow-xl max-w-4xl w-full mx-4 max-h-[85vh] overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-gray-200">
              <h3 className="font-bold text-gray-900">Mermaid出力</h3>
              <Button variant="ghost" size="sm" onClick={() => setShowMermaid(false)}>
                ✕
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 overflow-auto max-h-[65vh]">
              {/* コード */}
              <div>
                <div className="text-sm font-medium text-gray-700 mb-2">コード</div>
                <pre className="bg-gray-50 p-4 rounded-lg text-xs overflow-auto max-h-[50vh] border border-gray-200">
                  <code>{mermaidCode}</code>
                </pre>
              </div>
              {/* プレビュー */}
              <div>
                <div className="text-sm font-medium text-gray-700 mb-2 flex items-center gap-2">
                  <Eye className="w-4 h-4" />
                  プレビュー
                </div>
                <div className="bg-white p-4 rounded-lg border border-gray-200 overflow-auto max-h-[50vh]">
                  {mermaidSvg ? (
                    <div dangerouslySetInnerHTML={{ __html: mermaidSvg }} />
                  ) : (
                    <div className="text-gray-400 text-sm text-center py-8">
                      プレビュー読み込み中...
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2 p-4 border-t border-gray-200">
              <Button
                variant="outline"
                onClick={() => {
                  navigator.clipboard.writeText(mermaidCode);
                }}
              >
                コードをコピー
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  // マークダウン形式でコピー
                  const markdown = '```mermaid\n' + mermaidCode + '\n```';
                  navigator.clipboard.writeText(markdown);
                }}
              >
                Markdown形式でコピー
              </Button>
              <Button onClick={() => setShowMermaid(false)}>閉じる</Button>
            </div>
          </div>
        </div>
      )}

      {/* 再割当ダイアログ（ロールを非表示にする際、所属ノードを別ロールへ） */}
      <Dialog
        open={!!reassign}
        onOpenChange={(open) => {
          if (!open && !reassignBusy) setReassign(null);
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-gray-900">ノードの再割当</DialogTitle>
            <DialogDescription className="text-gray-500">
              「{roles.find((r) => r.id === reassign?.roleId)?.name ?? 'このロール'}
              」を非表示にする前に、所属するノードの割当先ロールを選んでください。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-[50vh] overflow-auto">
            {reassign?.nodes.map((node, idx) => (
              <div key={node.id} className="flex items-center gap-3">
                <span className="flex-1 text-sm text-gray-800 truncate">{node.label}</span>
                <PickField
                  label="割当先ロール"
                  className="w-48 shrink-0"
                  options={roleOptions(roles.filter((r) => r.id !== reassign?.roleId))}
                  value={node.targetRoleId}
                  onChange={(val) => {
                    setReassign((prev) =>
                      prev
                        ? {
                            ...prev,
                            nodes: prev.nodes.map((n, i) =>
                              i === idx ? { ...n, targetRoleId: val } : n
                            ),
                          }
                        : prev
                    );
                  }}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setReassign(null)}
              disabled={reassignBusy}
            >
              キャンセル
            </Button>
            <Button
              onClick={handleReassignConfirm}
              disabled={
                reassignBusy ||
                roles.filter((r) => r.id !== reassign?.roleId).length === 0
              }
            >
              {reassignBusy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              確定
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mermaidから生成ダイアログ */}
      <Dialog
        open={showMermaidImport}
        onOpenChange={(open) => {
          if (!open && !mermaidImporting) setShowMermaidImport(false);
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-1.5 text-gray-900">
              AIで生成
              <HelpTooltip text="Mermaid記法（flowchart / sequenceDiagram）の解析に加え、自然言語の業務説明からもAIがフローを生成できます。自然言語モードでは既存ロール・システム・情報種別を文脈として渡し、ipro-bot連携が有効な会社ではIPLoT頭脳（ASIS/TOBE業務フローの方法論）が適用されます。" />
            </DialogTitle>
            <DialogDescription className="text-gray-500">
              {mermaidImportMode === 'mermaid'
                ? 'Mermaid記法のテキスト（flowchart / sequenceDiagram）を貼り付けると、ロール・ノード・接続をこのフローに追加します。'
                : '業務のやり方を文章で説明すると、AIがロール・ノード・接続を設計してこのフローに追加します。'}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1 w-fit">
            <Button
              variant={mermaidImportMode === 'mermaid' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setMermaidImportMode('mermaid')}
              disabled={mermaidImporting}
              className="h-7 px-3 text-xs"
            >
              Mermaid
            </Button>
            <Button
              variant={mermaidImportMode === 'text' ? 'default' : 'ghost'}
              size="sm"
              onClick={() => setMermaidImportMode('text')}
              disabled={mermaidImporting}
              className="h-7 px-3 text-xs"
            >
              自然言語
            </Button>
          </div>
          <Textarea
            value={mermaidImportText}
            onChange={(e) => setMermaidImportText(e.target.value)}
            placeholder={
              mermaidImportMode === 'mermaid'
                ? 'flowchart TD\n  A[受注] --> B[出荷]'
                : '例: 顧客からFAXで注文が届いたら、営業事務が受注システムに入力する。在庫が足りない場合は購買部に発注を依頼し、揃い次第、倉庫担当がピッキングして出荷する。'
            }
            rows={12}
            className={`text-gray-800 min-h-[240px] ${mermaidImportMode === 'mermaid' ? 'font-mono text-xs' : 'text-sm'}`}
            disabled={mermaidImporting}
          />
          <AiModelSelect
            promptKey={mermaidImportMode === 'mermaid' ? 'mermaid-to-flow' : 'flow-from-text'}
            disabled={mermaidImporting}
          />
          {mermaidImportError && (
            <div className="flex items-start gap-2 text-sm text-red-600">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{mermaidImportError}</span>
            </div>
          )}
          <DialogFooter>
            <div className="mr-auto flex items-center gap-1">
              {mermaidImportMode === 'mermaid' && (
                <>
                  <span className="text-xs text-gray-400">サンプル:</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setMermaidImportText(MERMAID_SEQUENCE_SAMPLE)}
                    disabled={mermaidImporting}
                    className="text-gray-600"
                    title="シーケンス図（プロトコル図）のサンプルで上書きします。スイムレーンに最も自然に対応します。"
                  >
                    シーケンス図
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setMermaidImportText(MERMAID_SAMPLE)}
                    disabled={mermaidImporting}
                    className="text-gray-600"
                    title="flowchart のサンプルで上書きします。"
                  >
                    flowchart
                  </Button>
                </>
              )}
            </div>
            <Button
              variant="outline"
              onClick={() => setShowMermaidImport(false)}
              disabled={mermaidImporting}
            >
              キャンセル
            </Button>
            <Button
              onClick={handleMermaidImport}
              disabled={mermaidImporting || !mermaidImportText.trim()}
            >
              {mermaidImporting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              生成
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CanvasPage>
  );
}

