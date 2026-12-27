'use client';

/**
 * 日次ダイジェスト 管理ページ。
 *
 * Chat/メール/Drive更新などの生ログを、その日の人間可読な要約として1件記録する置き場。
 * 要約自体はこのページで書く／貼り付ける（AI生成はしない。エージェント経由で作った要約を
 * ここに保存しておくと、権限つきで横断検索できるようになる）。
 * projectId + date で一意なので、同じ日の分は新規作成できず、既存カードを編集する。
 * 一覧はカード形式（本文が長文になりうるため、Constraint/一次データ所在の表形式とは分ける）。
 */

import { AddPopover } from '@/components/ui/page-bar-tools';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import { Loader2, Plus, Trash2, NotebookText, ChevronDown, ChevronRight } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EditGate } from '@/components/edit-gate';
import { useReadOnly } from '@/components/read-only-context';
import { useSyncedDraft } from '@/hooks/use-synced-draft';
import { localDateString } from '@/lib/local-date';
import { dailyDigestApi, type DailyDigestMaster } from '@/lib/masters';
import { ApprovalStatusView } from '@/components/ui/approval-status';
import { Badge } from '@/components/ui/badge';

function linksToText(links: string[]): string {
  return links.join('\n');
}
function textToLinks(text: string): string[] {
  return text
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export default function DailyDigestsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  const [digests, setDigests] = useState<DailyDigestMaster[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 作成フォーム（date + title）。本文は作成直後にカードを開いて書く。
  const [newDate, setNewDate] = useState(() => localDateString());
  const [newTitle, setNewTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [expandedId, setExpandedId] = useKeptState<string | null>('expandedId', null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const ds = await dailyDigestApi.list(projectId);
      setDigests(ds);
    } catch (e) {
      setError(e instanceof Error ? e.message : '読み込みに失敗しました');
    }
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      await load();
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const handleCreate = useCallback(async () => {
    if (!newDate) return;
    setCreating(true);
    setError(null);
    try {
      const created = await dailyDigestApi.create(projectId, {
        date: newDate,
        title: newTitle.trim() || null,
        content: '（ここに要約を書いてください）',
      });
      setNewTitle('');
      setExpandedId(created.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '作成に失敗しました');
    } finally {
      setCreating(false);
    }
  }, [newDate, newTitle, projectId, load]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="日次ダイジェスト"
        description="Chat/メール/Drive更新などの生ログを、その日の要約として1件記録する置き場。"
        help="要約自体はこのページ（またはAIエージェント経由）で書きます。1プロジェクト・1日につき1件です。同じ日の分をもう一度作ることはできないので、既存のカードを開いて編集してください。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <AddPopover label="追加" wide>
              {() => (
                <div className="flex flex-wrap items-end gap-2">
            <div className="w-40 space-y-1">
              <label className="block text-[11px] font-medium text-gray-500">
                対象日<span className="ml-1 text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <div className="flex-1 min-w-[200px] space-y-1">
              <label className="block text-[11px] font-medium text-gray-500">タイトル（任意）</label>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreate();
                }}
                placeholder="未入力なら日付だけの表示になります"
                className="w-full rounded-md border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>
            <Button size="sm" onClick={() => void handleCreate()} disabled={creating || !newDate}>
              {creating ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Plus className="mr-1 h-4 w-4" />}
              追加
            </Button>
                </div>
              )}
            </AddPopover>
          <HowToPanel
            steps={[
              '対象日とタイトル（任意）を指定して「追加」すると、その日のカードが作られます。',
              'カードをクリックして開き、本文・出典メモ・リンクを編集します。入力欄から離れると自動保存されます。',
              'リンク欄は1行に1つのURLを入力すると、複数のリンクをまとめて登録できます。',
              '同じ日の分は2件目を作れません（すでにある場合は既存カードを編集してください）。',
              '不要になったカードはゴミ箱ボタンで削除します。',
            ]}
          />
          </>
        }
      />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
      )}

      {loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : digests.length === 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="px-4 py-10 text-center text-sm text-gray-400">
            まだ日次ダイジェストがありません。右上の「追加」から足してください。
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-2">
          {digests.map((d) => (
            <DigestCard
              key={d.id}
              digest={d}
              expanded={expandedId === d.id}
              onToggle={() => setExpandedId((cur) => (cur === d.id ? null : d.id))}
              onChanged={load}
              onError={setError}
              canEdit={canEdit}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1件（開閉式カード。開くと本文・出典・リンクをインライン編集）
// ---------------------------------------------------------------------------

function DigestCard({
  digest,
  expanded,
  onToggle,
  onChanged,
  onError,
  canEdit,
}: {
  digest: DailyDigestMaster;
  expanded: boolean;
  onToggle: () => void;
  onChanged: () => Promise<void> | void;
  onError: (msg: string | null) => void;
  canEdit: boolean;
}) {
  const [title, setTitle] = useSyncedDraft(digest.title ?? '');
  const [content, setContent] = useSyncedDraft(digest.content);
  const [sources, setSources] = useSyncedDraft(digest.sources ?? '');
  const [linksText, setLinksText] = useSyncedDraft(linksToText(digest.sourceLinks));
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState(false);

  const saveField = useCallback(
    async (patch: Record<string, unknown>) => {
      setBusy(true);
      onError(null);
      try {
        await dailyDigestApi.update(digest.id, patch);
        await onChanged();
      } catch (e) {
        onError(e instanceof Error ? e.message : '保存に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [digest.id, onChanged, onError],
  );

  const handleApprove = useCallback(async () => {
    setApproving(true);
    onError(null);
    try {
      await dailyDigestApi.approve(digest.id);
      await onChanged();
    } catch (e) {
      onError(e instanceof Error ? e.message : '承認に失敗しました');
    } finally {
      setApproving(false);
    }
  }, [digest.id, onChanged, onError]);

  const handleDelete = useCallback(
    async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!confirm(`${digest.date.slice(0, 10)} のダイジェストを削除しますか？`)) return;
      setBusy(true);
      onError(null);
      try {
        await dailyDigestApi.delete(digest.id);
        await onChanged();
      } catch (err) {
        onError(err instanceof Error ? err.message : '削除に失敗しました');
      } finally {
        setBusy(false);
      }
    },
    [digest.id, digest.date, onChanged, onError],
  );

  const inputCls =
    'w-full rounded-md border border-gray-200 bg-white px-2.5 py-1.5 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <Card className="bg-white border-gray-200">
      <CardContent className="p-0">
        <button
          type="button"
          onClick={onToggle}
          className="flex w-full items-center gap-2 px-4 py-3 text-left hover:bg-gray-50"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 flex-none animate-spin text-primary" />
          ) : expanded ? (
            <ChevronDown className="h-4 w-4 flex-none text-gray-400" />
          ) : (
            <ChevronRight className="h-4 w-4 flex-none text-gray-400" />
          )}
          <NotebookText className="h-4 w-4 flex-none text-gray-300" />
          <span className="font-mono text-sm font-semibold text-[#050f3e]">{digest.date.slice(0, 10)}</span>
          {digest.title && <span className="truncate text-sm text-gray-600">{digest.title}</span>}
          {digest.approvalStatus === 'APPROVED' ? (
            <Badge variant="secondary" className="flex-none border-emerald-200 bg-emerald-50 text-emerald-700">
              承認済み
            </Badge>
          ) : (
            <Badge variant="muted" className="flex-none">
              未承認
            </Badge>
          )}
          <span className="ml-auto flex-none text-xs text-gray-400">
            {digest.content.length > 40 ? `${digest.content.slice(0, 40)}…` : digest.content}
          </span>
          {canEdit && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => void handleDelete(e)}
              className="ml-2 flex-none rounded-md p-1.5 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
              title="このダイジェストを削除"
              aria-label="このダイジェストを削除"
            >
              <Trash2 className="h-4 w-4" />
            </span>
          )}
        </button>

        {expanded && (
          <EditGate dim={false}>
            <div className="space-y-3 border-t border-gray-100 px-4 py-3">
              <ApprovalStatusView
                status={digest.approvalStatus}
                approvedAt={digest.approvedAt}
                approvedByEmail={digest.approvedByEmail}
                updatedAt={digest.updatedAt}
                onApprove={() => void handleApprove()}
                busy={approving}
                canEdit={canEdit}
              />
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-gray-500">タイトル</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    setTitle(v);
                    if (v !== (digest.title ?? '')) void saveField({ title: v || null });
                  }}
                  className={inputCls}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-gray-500">
                  本文（要約）<span className="ml-1 text-rose-500">*</span>
                </label>
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    setContent(v);
                    if (v && v !== digest.content) void saveField({ content: v });
                  }}
                  rows={8}
                  className={`${inputCls} resize-y font-mono text-xs leading-relaxed`}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-gray-500">
                  出典メモ（例：Chat 5スペース・Drive更新・メール）
                </label>
                <input
                  value={sources}
                  onChange={(e) => setSources(e.target.value)}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    setSources(v);
                    if (v !== (digest.sources ?? '')) void saveField({ sources: v || null });
                  }}
                  className={inputCls}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-gray-500">
                  元の情報リソース（1行に1つURL）
                </label>
                <textarea
                  value={linksText}
                  onChange={(e) => setLinksText(e.target.value)}
                  onBlur={(e) => {
                    const next = textToLinks(e.target.value);
                    setLinksText(linksToText(next));
                    const current = digest.sourceLinks;
                    if (next.length !== current.length || next.some((v, i) => v !== current[i])) {
                      void saveField({ sourceLinks: next });
                    }
                  }}
                  rows={3}
                  className={`${inputCls} resize-y font-mono text-xs`}
                />
              </div>
            </div>
          </EditGate>
        )}
      </CardContent>
    </Card>
  );
}
