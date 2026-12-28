'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PickManyField } from '@/components/ui/pick-field';
import { likelyTasks } from '@/lib/issue-tree-tasks';
import { tasksApi, taskStatusLabels, type Task } from '@/lib/tasks';

type Row = { id: string; label: string; on: boolean; taskIds: string[] };

/** タスクの無い打ち手を、もうあるタスクにつなぐ。無ければ新しいタスクを作る。 */
export function LinkTasksDialog({
  projectId, treeId, nodes, tasks: openTasks, onClose, onDone,
}: {
  projectId: string;
  treeId: string;
  /** タスクの無い打ち手・行動 */
  nodes: readonly { id: string; label: string }[];
  /** まだどのカードにもつながっていないタスク */
  tasks: readonly Task[];
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  // 途中で失敗して読み直しても、選んだタスクの名前が消えないように、開いたときの一覧を使う
  const [tasks] = useState(openTasks);
  // 開いたときに一度だけ、名前と番号からつなぐ相手の見当をつける。同じタスクは2度使わない。
  const [rows, setRows] = useState<Row[]>(() => {
    const free = new Map(tasks.map((t) => [t.id, t]));
    return nodes.map((n) => {
      const found = likelyTasks(n.label, Array.from(free.values()));
      found.forEach((t) => free.delete(t.id));
      return { id: n.id, label: n.label, on: true, taskIds: found.map((t) => t.id) };
    });
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (id: string, next: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...next } : r)));

  const options = useMemo(
    () => tasks.map((t) => ({ value: t.id, label: t.title, sub: [taskStatusLabels[t.status]?.label, t.assigneeName].filter(Boolean).join(' / ') })),
    [tasks],
  );
  const chosen = rows.filter((r) => r.on);
  const toLink = chosen.flatMap((r) => r.taskIds.map((taskId) => ({ taskId, nodeId: r.id })));
  const toMake = chosen.filter((r) => r.taskIds.length === 0).map((r) => r.id);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      for (const { taskId, nodeId } of toLink) await tasksApi.update(taskId, { issueNodeId: nodeId });
      if (toMake.length > 0) await tasksApi.generateFromIssueTree(projectId, treeId, toMake);
      await onDone();
      onClose();
    } catch (e) {
      // 途中まで済んだ分を画面に出してから、続きをやり直せるようにする
      await onDone();
      setError(e instanceof Error ? e.message : 'タスクの反映に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>打ち手をタスク化</DialogTitle>
          <DialogDescription>
            タスクのない打ち手です。既存のタスクに紐付けるか、新しいタスクを作成します。番号や名前の近いタスクは、あらかじめ選択されています。
          </DialogDescription>
        </DialogHeader>
        <ul className="divide-y divide-gray-200 border-y border-gray-200">
          {rows.map((r) => (
            <li key={r.id} className="grid gap-2 py-2.5 sm:grid-cols-2 sm:items-start">
              <label className="flex min-w-0 items-start gap-2 text-sm text-gray-900">
                <input
                  type="checkbox"
                  checked={r.on}
                  disabled={saving}
                  onChange={(e) => change(r.id, { on: e.target.checked })}
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span className="min-w-0 break-words">{r.label}</span>
              </label>
              <div className={r.on ? 'min-w-0' : 'min-w-0 opacity-50'}>
                <PickManyField
                  label={`「${r.label}」のタスク`}
                  options={options.filter((o) => !rows.some((x) => x.id !== r.id && x.taskIds.includes(o.value)))}
                  values={r.taskIds}
                  onChange={(taskIds) => change(r.id, { taskIds })}
                  disabled={!r.on || saving}
                />
                {r.taskIds.length === 0 && r.on && <p className="mt-1 text-xs text-gray-600">新しいタスクを作成します</p>}
              </div>
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-gray-600">
            紐付けるタスク {toLink.length}件・新規作成するタスク {toMake.length}件
          </p>
          <Button variant="outline" onClick={onClose} disabled={saving}>キャンセル</Button>
          <Button onClick={() => void save()} disabled={saving || chosen.length === 0} className="bg-blue-600 hover:bg-blue-700">
            {saving ? '反映中…' : `${chosen.length}件を反映`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
