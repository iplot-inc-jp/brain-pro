'use client';

import { useCallback, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PickField } from '@/components/ui/pick-field';
import { PATTERN_META, shownPattern, type IssueTreePattern } from '@/lib/issue-tree-patterns';
import { requestJson } from '@/lib/record-fields';

type Counts = { moved: number; underCause: number };
type TreeRow = { id: string; name: string; pattern?: IssueTreePattern };

/** 別のツリーの中身を、いま開いているツリーに移して1本にする。 */
export function MergeTreeDialog({
  projectId, treeId, onClose, onDone,
}: {
  projectId: string;
  treeId: string;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const [names, setNames] = useState<Record<string, string>>({});
  const [source, setSource] = useState('');
  const [counts, setCounts] = useState<Counts | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTrees = useCallback(async () => {
    const trees = (await requestJson<TreeRow[]>('GET', `/projects/${projectId}/issue-trees`)).filter((t) => t.id !== treeId);
    setNames(Object.fromEntries(trees.map((t) => [t.id, t.name])));
    return trees.map((t) => ({ value: t.id, label: t.name, sub: t.pattern ? PATTERN_META[shownPattern(t.pattern)].label : null }));
  }, [projectId, treeId]);

  const merge = (sourceTreeId: string, dryRun?: true) =>
    requestJson<Counts>('POST', `/issue-trees/${treeId}/merge`, dryRun ? { sourceTreeId, dryRun } : { sourceTreeId });

  const choose = async (id: string) => {
    setSource(id);
    setCounts(null);
    setError(null);
    try {
      setCounts(await merge(id, true));
    } catch (e) {
      setError(e instanceof Error ? e.message : '中身を確かめられませんでした');
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await merge(source);
      await onDone();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'まとめられませんでした');
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>ツリーを1本にまとめる</DialogTitle>
          <DialogDescription>選んだツリーのカードを、このツリーに移します。打ち手は、もとになった原因の下に入ります。</DialogDescription>
        </DialogHeader>
        <PickField label="入れるツリー" options={loadTrees} value={source} onChange={(v) => void choose(v)} placeholder="ツリーを選ぶ" disabled={saving} />
        {counts && (
          <div className="space-y-1.5 text-sm text-gray-800">
            <p>{counts.moved}枚のカードを移します。そのうち{counts.underCause}枚は、もとになった原因の下に入ります。</p>
            <p>つながっているタスクと課題（GAP）は、そのまま残ります。</p>
            <p className="text-red-700">
              「{names[source] ?? '選んだツリー'}」は一覧から無くなり、共有リンクも開けなくなります。元の2本には戻せません。
            </p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>キャンセル</Button>
          <Button onClick={() => void save()} disabled={!counts || saving} className="bg-blue-600 hover:bg-blue-700">
            {saving ? 'まとめています…' : 'まとめる'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
