'use client';

import { KnownItems } from '@/components/known/known-items';
import type { KnownItem } from '@/lib/known-items';
import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import Link from 'next/link';
import { AiModelSelect } from '@/components/prompts/ai-model-select';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
  Plus,
  Loader2,
  FileText,
  Sparkles,
  ChevronRight,
  ChevronDown,
  Link as LinkIcon,
  Trash2,
  Edit,
  AlertCircle,
  Brain,
  Paperclip,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { useReadOnly } from '@/components/read-only-context';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import { EditGate } from '@/components/edit-gate';
import { FileDropZone } from '@/components/ui/file-drop-zone';
import {
  projectAttachmentApi,
  type ProjectAttachment,
} from '@/lib/project-attachments';
import { uploadProjectFile } from '@/lib/upload';
import { DeletedSection } from '@/components/known/deleted-filter';
import { FileImage, FileLink } from '@/components/ui/protected-file';

// このページの関連資料を識別するフォルダタグ（共有プールを「要求定義」だけに絞り込む）。
const MATERIAL_FOLDER = '要求定義';

/** ファイルサイズの簡易表示（B / KB / MB） */
function formatBytes(size: number): string {
  if (size < 1024) return `${size}B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)}KB`;
  return `${(size / (1024 * 1024)).toFixed(1)}MB`;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

type Requirement = {
  id: string;
  code: string;
  title: string;
  description?: string;
  originalText?: string;
  type: string;
  priority: string;
  status: string;
  depth: number;
  order: number;
  children?: Requirement[];
  flowMappings?: any[];
  crudMappings?: any[];
};

const typeLabels: Record<string, string> = {
  FUNCTIONAL: '機能要求',
  NON_FUNCTIONAL: '非機能要求',
  BUSINESS_RULE: 'ビジネスルール',
  CONSTRAINT: '制約',
  INTERFACE: 'インターフェース',
  DATA: 'データ要求',
};

const priorityLabels: Record<string, { label: string; color: string }> = {
  HIGH: { label: '高', color: 'text-red-600 bg-red-50 border-red-200' },
  MEDIUM: { label: '中', color: 'text-amber-600 bg-amber-50 border-amber-200' },
  LOW: { label: '低', color: 'text-green-600 bg-green-50 border-green-200' },
};

const statusLabels: Record<string, { label: string; color: string }> = {
  DRAFT: { label: '下書き', color: 'text-gray-600 bg-gray-100' },
  REVIEW: { label: 'レビュー中', color: 'text-blue-600 bg-blue-100' },
  APPROVED: { label: '承認済', color: 'text-green-600 bg-green-100' },
  IMPLEMENTED: { label: '実装済', color: 'text-purple-600 bg-purple-100' },
  VERIFIED: { label: '検証済', color: 'text-emerald-600 bg-emerald-100' },
};

const EMPTY_FORM = {
  title: '',
  description: '',
  type: 'FUNCTIONAL',
  priority: 'MEDIUM',
  status: 'DRAFT',
  parentId: '',
};

/** ツリーの中の 1 件だけを書きかえる。 */
function patchTree(items: Requirement[], id: string, patch: Partial<Requirement>): Requirement[] {
  return items.map((r) =>
    r.id === id
      ? { ...r, ...patch }
      : r.children?.length
        ? { ...r, children: patchTree(r.children, id, patch) }
        : r,
  );
}

type Saved = { children?: Saved[] };
const countRequirements = (saved: Saved[] = []): number => saved.reduce((sum, one) => sum + 1 + countRequirements(one.children), 0);

export default function RequirementsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedIds, setExpandedIds] = useKeptState<Set<string>>('expandedIds', new Set());

  // 関連資料（プロジェクト直下の共有プール。folder='要求定義' で絞り込み表示）
  const [attachments, setAttachments] = useState<ProjectAttachment[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(true);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachmentUploading, setAttachmentUploading] = useState(false);

  // AI変換
  const [isAiDialogOpen, setIsAiDialogOpen] = useState(false);
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  /** 変換のあと、登録しなかったものを見せている間の結果 */
  const [aiDone, setAiDone] = useState<{ created: number; known: KnownItem[] } | null>(null);

  // 手動追加・編集（同じ入力欄を使う。editing があれば編集）
  const [editing, setEditing] = useState<Requirement | null>(null);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // 一覧の取得・削除の失敗
  const [listError, setListError] = useState<string | null>(null);
  const [newRequirement, setNewRequirement] = useState(EMPTY_FORM);

  const getHeaders = useCallback(() => {
    const token = localStorage.getItem('accessToken');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchRequirements = useCallback(async () => {
    setLoading(true);
    setListError(null);
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/requirements/project/${projectId}`, { headers });
      if (res.ok) {
        const data = await res.json();
        setRequirements(data);
      } else {
        setListError('要求の取得に失敗しました');
      }
    } catch (err) {
      console.error('Failed to fetch requirements:', err);
      setListError('要求の取得に失敗しました');
    } finally {
      setLoading(false);
    }
  }, [projectId, getHeaders]);

  useEffect(() => {
    fetchRequirements();
  }, [fetchRequirements]);

  // 関連資料の取得（共有プールを folder='要求定義' で絞り込み）
  const fetchAttachments = useCallback(async () => {
    setAttachmentsLoading(true);
    setAttachmentError(null);
    try {
      const list = await projectAttachmentApi.list(projectId);
      setAttachments(list.filter((a) => a.folder === MATERIAL_FOLDER));
    } catch (e) {
      setAttachmentError(
        e instanceof Error ? e.message : '関連資料の取得に失敗しました',
      );
    } finally {
      setAttachmentsLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void fetchAttachments();
  }, [fetchAttachments]);

  // 複数ファイルを逐次アップロード（folder='要求定義' タグ付き＝共有プール／ナレッジ取り込み対象）
  const uploadAttachments = useCallback(
    async (files: File[]) => {
      setAttachmentUploading(true);
      setAttachmentError(null);
      const failed: string[] = [];
      for (const file of files) {
        try {
          // 共有プール: client直Blob（大ファイル可）→ 失敗/未設定時はサーバ経由(4MB)へフォールバック。
          // folder で「要求定義」タグを付け、このページの一覧に表示する。
          await uploadProjectFile(projectId, file, { folder: MATERIAL_FOLDER });
        } catch {
          failed.push(file.name);
        }
      }
      try {
        const list = await projectAttachmentApi.list(projectId);
        setAttachments(list.filter((a) => a.folder === MATERIAL_FOLDER));
      } catch {
        // 一覧の再取得に失敗してもアップロード自体の結果表示は維持する
      }
      if (failed.length > 0) {
        setAttachmentError(`アップロードに失敗しました: ${failed.join('、')}`);
      }
      setAttachmentUploading(false);
    },
    [projectId],
  );

  const deleteAttachment = useCallback(async (attachment: ProjectAttachment) => {
    if (!window.confirm(`「${attachment.filename}」を削除しますか？`)) return;
    setAttachmentError(null);
    try {
      await projectAttachmentApi.remove(attachment.id);
      setAttachments((prev) => prev.filter((a) => a.id !== attachment.id));
    } catch (e) {
      setAttachmentError(e instanceof Error ? e.message : '削除に失敗しました');
    }
  }, []);

  // AI変換実行
  const handleAiParse = async () => {
    if (!aiInput.trim()) return;

    setAiLoading(true);
    setAiError(null);
    setAiDone(null);

    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/requirements/parse`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId,
          text: aiInput,
        }),
      });

      if (res.ok) {
        const { saved, known } = await res.json();
        await fetchRequirements();
        setAiInput('');
        // 登録しなかったものがあるときは、何と同じだったかを見せてから閉じる
        if (known?.length > 0) setAiDone({ created: countRequirements(saved), known });
        else setIsAiDialogOpen(false);
      } else {
        const data = await res.json();
        setAiError(data.message || 'AI変換に失敗しました');
      }
    } catch (err) {
      setAiError('エラーが発生しました');
    } finally {
      setAiLoading(false);
    }
  };

  // 手動追加
  const handleAddRequirement = async () => {
    if (!newRequirement.title.trim() || adding) return;

    setAdding(true);
    setAddError(null);
    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/requirements`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId,
          title: newRequirement.title,
          description: newRequirement.description,
          type: newRequirement.type,
          priority: newRequirement.priority,
          parentId: newRequirement.parentId || undefined,
        }),
      });

      if (res.ok) {
        await fetchRequirements();
        setIsAddDialogOpen(false);
        setNewRequirement(EMPTY_FORM);
      } else {
        setAddError('要求の追加に失敗しました');
      }
    } catch (err) {
      console.error('Failed to add requirement:', err);
      setAddError('要求の追加に失敗しました');
    } finally {
      setAdding(false);
    }
  };

  const openAdd = (parentId: string) => {
    // 編集で入れた値を、新しい要求に持ち込まない
    setNewRequirement((prev) => (editing ? { ...EMPTY_FORM, parentId } : { ...prev, parentId }));
    setEditing(null);
    setAddError(null);
    setIsAddDialogOpen(true);
  };

  const openEdit = (req: Requirement) => {
    setEditing(req);
    setNewRequirement({
      title: req.title,
      description: req.description ?? '',
      type: req.type,
      priority: req.priority,
      status: req.status,
      parentId: '',
    });
    setAddError(null);
    setIsAddDialogOpen(true);
  };

  // 編集の保存。変えた項目だけを送るので、同時に別の項目を直した人の入力は消えない。
  const handleSaveEdit = async () => {
    if (!editing || !newRequirement.title.trim() || adding) return;
    const patch: Partial<Requirement> = {};
    for (const key of ['title', 'description', 'type', 'priority', 'status'] as const) {
      if (newRequirement[key] !== (editing[key] ?? '')) patch[key] = newRequirement[key];
    }
    if (Object.keys(patch).length === 0) {
      setIsAddDialogOpen(false);
      return;
    }

    setAdding(true);
    setAddError(null);
    try {
      const res = await fetch(`${API_URL}/api/requirements/${editing.id}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      // 読み直すと一覧の先頭に戻ってしまうので、その行だけを書きかえる
      setRequirements((prev) => patchTree(prev, editing.id, patch));
      setIsAddDialogOpen(false);
    } catch (err) {
      console.error('Failed to update requirement:', err);
      setAddError('保存できませんでした。再度「保存」を押してください。');
    } finally {
      setAdding(false);
    }
  };

  // 削除
  const handleDelete = async (id: string) => {
    if (!confirm('この要求を削除しますか？子要求も削除されます。')) return;

    try {
      const headers = getHeaders();
      const res = await fetch(`${API_URL}/api/requirements/${id}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      await fetchRequirements();
    } catch (err) {
      console.error('Failed to delete:', err);
      setListError('要求の削除に失敗しました');
    }
  };

  // 展開/折りたたみ
  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // キーボードショートカット
  const [howToOpen, setHowToOpen] = useState(false);
  const openHowTo = useCallback(() => setHowToOpen(true), []);

  // ダイアログを開いている間のショートカットは無視する
  // （開き直すと parentId が消え、子要求のつもりが最上位に追加されてしまう）
  const dialogOpen = isAddDialogOpen || isAiDialogOpen;

  const openManualAdd = useCallback(() => {
    if (!canEdit || dialogOpen) return;
    openAdd('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, dialogOpen, editing]);

  useKeyboardShortcuts([
    { combo: 'n', handler: openManualAdd },
    { combo: 'mod+enter', handler: openManualAdd },
    { combo: 'g', handler: () => { if (canEdit && !dialogOpen) setIsAiDialogOpen(true); } },
    { combo: 'shift+/', handler: openHowTo },
  ]);

  // 要求ツリーを再帰的に表示
  const renderRequirementTree = (items: Requirement[], depth: number = 0) => {
    return items.map((req) => {
      const isExpanded = expandedIds.has(req.id);
      const hasChildren = req.children && req.children.length > 0;
      const priority = priorityLabels[req.priority] || priorityLabels.MEDIUM;
      const status = statusLabels[req.status] || statusLabels.DRAFT;

      return (
        <div key={req.id} className="group">
          <div
            className={`flex flex-wrap items-start gap-x-3 gap-y-1 rounded-lg p-3 transition-colors hover:bg-gray-50 sm:flex-nowrap ${
              depth > 0 ? 'ml-6 border-l-2 border-gray-200 pl-4' : ''
            }`}
          >
            {/* 展開ボタン */}
            <button
              onClick={() => toggleExpand(req.id)}
              className={`mt-1 p-0.5 rounded hover:bg-gray-200 ${!hasChildren ? 'invisible' : ''}`}
              aria-expanded={hasChildren ? isExpanded : undefined}
              aria-label={`${req.code} の子要求を${isExpanded ? '閉じる' : '開く'}`}
            >
              {isExpanded ? (
                <ChevronDown className="h-4 w-4 text-gray-500" />
              ) : (
                <ChevronRight className="h-4 w-4 text-gray-500" />
              )}
            </button>

            {/* メインコンテンツ */}
            <div className="flex-1 min-w-0">
              <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 [&>span]:whitespace-nowrap">
                <span className="text-xs font-mono text-gray-400">{req.code}</span>
                <span className={`text-xs px-2 py-0.5 rounded border ${priority.color}`}>
                  {priority.label}
                </span>
                <span className={`text-xs px-2 py-0.5 rounded ${status.color}`}>
                  {status.label}
                </span>
                <span className="text-xs text-gray-400">
                  {typeLabels[req.type] || req.type}
                </span>
              </div>
              <h3 className="font-medium text-gray-900">{req.title}</h3>
              {req.description && (
                <p className="text-sm text-gray-500 mt-1 line-clamp-2">{req.description}</p>
              )}
              {/* 紐付け情報 */}
              {((req.flowMappings?.length ?? 0) > 0 || (req.crudMappings?.length ?? 0) > 0) && (
                <div className="flex gap-2 mt-2">
                  {(req.flowMappings?.length ?? 0) > 0 && (
                    <span className="text-xs text-blue-600 bg-blue-50 px-2 py-0.5 rounded">
                      <LinkIcon className="h-3 w-3 inline mr-1" />
                      {req.flowMappings?.length} フロー
                    </span>
                  )}
                  {(req.crudMappings?.length ?? 0) > 0 && (
                    <span className="text-xs text-green-600 bg-green-50 px-2 py-0.5 rounded">
                      <LinkIcon className="h-3 w-3 inline mr-1" />
                      {req.crudMappings?.length} CRUD
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* アクション（閲覧専用時は出さない） */}
            {canEdit && (
            <div className="flex gap-1 max-sm:w-full max-sm:justify-end opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => openEdit(req)}
                title="編集"
                aria-label={`${req.code} を編集`}
              >
                <Edit className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => openAdd(req.id)}
                title="子要求を追加"
              >
                <Plus className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0 text-red-500 hover:text-red-600 hover:bg-red-50"
                onClick={() => handleDelete(req.id)}
                title="削除"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            )}
          </div>

          {/* 子要求 */}
          {hasChildren && isExpanded && (
            <div className="mt-1">{renderRequirementTree(req.children!, depth + 1)}</div>
          )}
        </div>
      );
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="要求定義"
        description="システムが満たすべきことを、親子関係で整理します。"
        help="機能要求・非機能要求・制約などを親子ツリーで整理し、優先度と状態で、何をどの順に実現するかを明確にします。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
          <HowToPanel
            open={howToOpen}
            onOpenChange={setHowToOpen}
              steps={[
                '「AIで生成」に要望を自然言語で入力すると、AIが要求ツリーに変換します。',
                '手動の場合は「要求を追加」からタイトル・説明・タイプ・優先度を入力します。',
                '各行にカーソルを合わせると表示される鉛筆で内容・優先度・状態を編集、「＋」で子要求を追加、ゴミ箱で削除できます（子要求も一緒に削除）。',
              ]}
              shortcuts={[
                { keys: 'N', desc: '要求を手動追加するダイアログを開く' },
                { keys: '⌘/Ctrl+Enter', desc: '要求を手動追加するダイアログを開く' },
                { keys: 'G', desc: 'AIで生成ダイアログを開く' },
                { keys: 'Shift+/（?）', desc: 'この操作方法を開く' },
              ]}
            />
          <ManualButton feature="requirements" />
          <FeatureSectionIo
            projectId={projectId}
            sectionKey="requirements"
            label="要求定義"
            canEdit={canEdit}
            onDone={() => void fetchRequirements()}
          />
          {canEdit && (
            <>
              <Button
                variant="outline"
                onClick={() => setIsAiDialogOpen(true)}
                className="border-purple-300 text-purple-700 hover:bg-purple-50"
              >
                <Sparkles className="h-4 w-4 mr-2" />
                AIで生成
              </Button>
              <Button
                onClick={openManualAdd}
                className="bg-blue-600 hover:bg-blue-700"
              >
                <Plus className="h-4 w-4 mr-2" />
                要求を追加
              </Button>
            </>
          )}
          </>
        }
      />

      {listError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {listError}
        </div>
      )}

      {/* 要求一覧（展開は閲覧専用でも使える） */}
      {requirements.length > 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="p-4">{renderRequirementTree(requirements)}</CardContent>
        </Card>
      ) : (
        <Card className="bg-white border-gray-200">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <div className="w-16 h-16 rounded-full bg-gray-100 flex items-center justify-center mb-4">
              <FileText className="h-8 w-8 text-gray-400" />
            </div>
            <p className="text-gray-500 mb-2">要求がありません</p>
            <p className="text-sm text-gray-400 mb-4">
              AIで自然言語から生成するか、手動で追加してください
            </p>
            {canEdit && (
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setIsAiDialogOpen(true)}
                className="border-purple-300 text-purple-700"
              >
                <Sparkles className="h-4 w-4 mr-2" />
                AIで生成
              </Button>
              <Button
                onClick={openManualAdd}
                className="bg-blue-600 hover:bg-blue-700"
              >
                <Plus className="h-4 w-4 mr-2" />
                手動で追加
              </Button>
            </div>
            )}
          </CardContent>
        </Card>
      )}

      <DeletedSection projectId={projectId} models={['requirement']} />
      {/* 関連資料（プロジェクト直下の共有プール。folder='要求定義' タグ付き。アップロード即保存） */}
      <Card className="bg-white border-gray-200">
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#050f3e]">
              <Paperclip className="h-4 w-4 text-primary" />
              関連資料
            </h2>
            <span className="text-xs text-gray-400">
              要件メモ・参考資料など（全形式・複数可）
            </span>
          </div>

          {/* ナレッジと共通の資料プールである旨の明示＋取り込みページ導線 */}
          <p className="flex flex-wrap items-center gap-1 text-xs text-gray-500">
            <Brain className="h-3.5 w-3.5 shrink-0 text-primary" />
            ここの資料は<span className="font-medium text-[#050f3e]">ナレッジの取込元</span>と共通です。各資料の
            <Brain className="inline h-3 w-3" />
            ボタン、または
            <Link
              href={`/dashboard/projects/${projectId}/knowledge/ingestion`}
              className="text-primary underline-offset-2 hover:underline"
            >
              ナレッジ取込
            </Link>
            からナレッジ化できます。
          </p>

          {/* ドラッグ&ドロップ（クリックでファイル選択も可）。複数可・逐次アップロード */}
          <EditGate dim={false}>
            <FileDropZone
              onFiles={(files) => void uploadAttachments(files)}
              busy={attachmentUploading}
              className="py-3"
            >
              <span className="inline-flex items-center gap-1.5">
                <Paperclip className="h-3.5 w-3.5 text-gray-400" />
                ファイルをドラッグ＆ドロップ、またはクリックして選択
              </span>
            </FileDropZone>
          </EditGate>

          {attachmentError && (
            <p className="flex items-center gap-1 text-xs text-red-600">
              <AlertCircle className="h-3 w-3 shrink-0" />
              {attachmentError}
            </p>
          )}

          {attachmentsLoading ? (
            <div className="flex items-center gap-2 py-2 text-xs text-gray-500">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              読込中…
            </div>
          ) : attachments.length === 0 ? (
            <p className="py-1 text-xs text-gray-400">
              関連資料はまだありません。アップロードした資料はナレッジ取込の対象（共有プール）になります。
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {attachments.map((a) => {
                const isImage = a.kind === 'IMAGE' || a.mimeType.startsWith('image/');
                return (
                  <li key={a.id} className="rounded border border-gray-200 bg-white p-1.5">
                    <FileLink
                      href={projectAttachmentApi.fileUrl(a.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block"
                      title={a.filename}
                    >
                      {isImage ? (
                        // 画像はサムネイル表示（クリックで原寸を別タブ表示）
                        <FileImage
                          src={projectAttachmentApi.fileUrl(a.id)}
                          alt={a.filename}
                          className="h-24 w-full rounded bg-gray-100 object-cover"
                        />
                      ) : (
                        // PDF 等はファイル名リンク
                        <span className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded bg-gray-50 px-2 text-center">
                          <FileText className="h-6 w-6 text-gray-400" />
                          <span className="line-clamp-2 break-all text-[11px] text-blue-600 underline">
                            {a.filename}
                          </span>
                        </span>
                      )}
                    </FileLink>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <span
                        className="min-w-0 flex-1 truncate text-[11px] text-gray-500"
                        title={a.filename}
                      >
                        {a.filename}
                      </span>
                      <span className="shrink-0 text-[10px] text-gray-400">
                        {formatBytes(a.size)}
                      </span>
                      <Link
                        href={`/dashboard/projects/${projectId}/knowledge/ingestion?attach=${a.id}`}
                        className="shrink-0 rounded p-1 text-gray-400 hover:bg-blue-50 hover:text-primary"
                        title="ナレッジに取込"
                        aria-label={`${a.filename} をナレッジに取込`}
                      >
                        <Brain className="h-3.5 w-3.5" />
                      </Link>
                      <EditGate dim={false}>
                        <button
                          type="button"
                          onClick={() => void deleteAttachment(a)}
                          className="shrink-0 rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                          title="削除"
                          aria-label={`${a.filename} を削除`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </EditGate>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* AI生成ダイアログ */}
      <Dialog
        open={isAiDialogOpen}
        onOpenChange={(open) => {
          setIsAiDialogOpen(open);
          if (!open) setAiDone(null);
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle className="text-gray-900 flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-purple-600" />
              AIで要求を生成
              <HelpTooltip text="文章で入力した要望を、親子の要求に分割して一覧に追加します。追加後は、各行の鉛筆で内容や優先度を編集できます。" />
            </DialogTitle>
            <DialogDescription className="sr-only">
              自然言語でシステムの要望を入力すると、要求定義に変換されます
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <Textarea
              placeholder={`例：
ユーザー登録機能が必要です。メールアドレスとパスワードで登録でき、確認メールを送信します。パスワードは8文字以上で、英数字を含む必要があります。

また、ログイン機能も必要で、3回ログインに失敗するとアカウントがロックされます。`}
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              className="min-h-[200px] bg-white border-gray-300"
            />

            <div className="space-y-2">
              <AiModelSelect promptKey="requirement-parse" disabled={aiLoading} />
            </div>

            {aiDone && (
              <div className="space-y-2">
                <p role="status" className="text-sm text-gray-700">
                  {aiDone.created > 0 ? `${aiDone.created}件を登録しました。` : '新しい要求はありませんでした。'}次の要求は、登録済みまたは削除済みのため除外しました。
                </p>
                <KnownItems projectId={projectId} items={aiDone.known} onRestored={fetchRequirements} />
              </div>
            )}

            {aiError && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                {aiError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setIsAiDialogOpen(false);
                setAiDone(null);
              }}
            >
              {aiDone ? '閉じる' : 'キャンセル'}
            </Button>
            <Button
              onClick={handleAiParse}
              disabled={!aiInput.trim() || aiLoading}
              className="bg-purple-600 hover:bg-purple-700"
            >
              {aiLoading ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  変換中...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4 mr-2" />
                  要求に変換
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 手動追加・編集ダイアログ */}
      <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-gray-900">{editing ? '要求を編集' : '要求を追加'}</DialogTitle>
            <DialogDescription className="text-gray-500">
              {editing
                ? `${editing.code} の内容と状態を編集します`
                : newRequirement.parentId
                  ? '子要求として追加されます'
                  : '新しい要求を追加します'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="req-title" className="text-gray-700">タイトル</Label>
              <Input
                id="req-title"
                placeholder="ユーザー登録機能"
                value={newRequirement.title}
                onChange={(e) => setNewRequirement({ ...newRequirement, title: e.target.value })}
                className="bg-white border-gray-300"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="req-description" className="text-gray-700">説明</Label>
              <Textarea
                id="req-description"
                rows={editing ? 8 : undefined}
                placeholder="要求の詳細な説明..."
                value={newRequirement.description}
                onChange={(e) =>
                  setNewRequirement({ ...newRequirement, description: e.target.value })
                }
                className="bg-white border-gray-300"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Label className="text-gray-700">タイプ</Label>
                  <HelpTooltip text="要求の種類です。機能要求（ユーザーができること）／非機能要求（性能・セキュリティなど）／ビジネスルール／制約／インターフェース／データ要求から選択します。" />
                </div>
                <Select
                  value={newRequirement.type}
                  onValueChange={(v) => setNewRequirement({ ...newRequirement, type: v })}
                >
                  <SelectTrigger aria-label="タイプ" className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {Object.entries(typeLabels).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Label className="text-gray-700">優先度</Label>
                  <HelpTooltip text="この要求の実装優先度です。高＝必須、中＝重要、低＝余裕があれば。着手順の判断材料になります。" />
                </div>
                <Select
                  value={newRequirement.priority}
                  onValueChange={(v) => setNewRequirement({ ...newRequirement, priority: v })}
                >
                  <SelectTrigger aria-label="優先度" className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {Object.entries(priorityLabels).map(([value, { label }]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {editing && (
              <div className="space-y-2">
                <Label className="text-gray-700">状態</Label>
                <Select
                  value={newRequirement.status}
                  onValueChange={(v) => setNewRequirement({ ...newRequirement, status: v })}
                >
                  <SelectTrigger aria-label="状態" className="bg-white border-gray-300">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-white">
                    {Object.entries(statusLabels).map(([value, { label }]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {addError && (
              <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
                {addError}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddDialogOpen(false)}>
              キャンセル
            </Button>
            <Button
              onClick={editing ? handleSaveEdit : handleAddRequirement}
              disabled={!newRequirement.title.trim() || adding}
              className="bg-blue-600 hover:bg-blue-700"
            >
              {editing ? '保存' : '追加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

