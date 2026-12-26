'use client';

/** 1プロジェクトに何枚もある DFD の、切り替え・新規作成・名前の変更・削除。 */

import { useState } from 'react';
import { ChevronDown, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/use-toast';
import { cn } from '@/lib/utils';
import type { DfdKind, DfdSummary } from '@/lib/dfd';

const GROUPS: { kind: DfdKind; label: string }[] = [
  { kind: 'MAIN', label: '全体' },
  { kind: 'EXTRA', label: '追加した図' },
  { kind: 'FLOW', label: '業務フローごとの図' },
];

/** 図の呼び名。全体の図は1枚だけなので、保存されている題名より役割で呼ぶ。 */
export function dfdName(diagram: { kind?: DfdKind; flowId: string | null; title: string | null; flowName?: string | null }): string {
  const kind = diagram.kind ?? (diagram.flowId ? 'FLOW' : 'MAIN');
  if (kind === 'MAIN') return 'プロジェクト全体';
  return (kind === 'FLOW' ? diagram.flowName : null) || diagram.title || '名前のない図';
}

export function DfdPicker({
  current,
  currentId,
  diagrams,
  onSelect,
}: {
  current: string;
  currentId: string | null;
  diagrams: DfdSummary[];
  onSelect: (diagram: DfdSummary) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${current}（図を切り替える）`}
          title="図を切り替える"
          className="inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          <span className="max-w-44 truncate 2xl:max-w-80">{current}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-gray-500" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[70vh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto bg-white">
        {GROUPS.map(({ kind, label }) => {
          const items = diagrams.filter((d) => d.kind === kind);
          if (items.length === 0) return null;
          return (
            <div key={kind}>
              {kind !== 'MAIN' && <DropdownMenuSeparator />}
              {kind !== 'MAIN' && <DropdownMenuLabel className="text-xs font-medium text-gray-500">{label}</DropdownMenuLabel>}
              {items.map((d) => (
                <DropdownMenuItem
                  key={d.id}
                  onSelect={() => onSelect(d)}
                  className={cn('justify-between gap-3', d.id === currentId && 'bg-blue-50 font-medium text-blue-700')}
                >
                  <span className="min-w-0 truncate">{dfdName(d)}</span>
                  <span className="shrink-0 text-xs text-gray-400">{d.nodeCount === 0 ? '空' : `${d.nodeCount}個`}</span>
                </DropdownMenuItem>
              ))}
            </div>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useSubmit(onDone: () => void) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      onDone();
    } catch (err) {
      toast({ variant: 'destructive', title: err instanceof Error ? err.message : '保存できませんでした' });
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** 新しい図を作る／いまの図の名前を変える。閉じているあいだは置かない（開くたびに入力を作り直す）。 */
export function DfdNameDialog({
  mode,
  initialTitle = '',
  copyable = false,
  onSubmit,
  onClose,
}: {
  mode: 'create' | 'rename';
  initialTitle?: string;
  /** いま開いている図に中身があり、写して始められるか。 */
  copyable?: boolean;
  onSubmit: (title: string, copy: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  const [copy, setCopy] = useState(false);
  const { busy, run } = useSubmit(onClose);
  const create = mode === 'create';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{create ? '新しいDFD' : '図の名前を変える'}</DialogTitle>
          <DialogDescription>
            {create ? '業務の範囲やシステムごとに分けて、何枚でも作れます。' : '図の中身は変わりません。'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) void run(() => onSubmit(title.trim(), copy));
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="dfd-title">図の名前</Label>
            <Input
              id="dfd-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={create ? '例: 基幹システムまわり' : undefined}
              autoFocus
              className="bg-white"
            />
          </div>
          {create && (
            <fieldset className="space-y-1.5 text-sm text-gray-700">
              <legend className="mb-1.5 font-medium">始め方</legend>
              <label className="flex items-center gap-2">
                <input type="radio" name="dfd-start" checked={!copy} onChange={() => setCopy(false)} />
                白紙から描く
              </label>
              <label className={cn('flex items-center gap-2', !copyable && 'text-gray-400')}>
                <input type="radio" name="dfd-start" checked={copy} disabled={!copyable} onChange={() => setCopy(true)} />
                いま開いている図を写す
              </label>
            </fieldset>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              やめる
            </Button>
            <Button type="submit" disabled={busy || !title.trim()}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {create ? '作る' : '変える'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DfdDeleteDialog({
  name,
  nodeCount,
  onSubmit,
  onClose,
}: {
  name: string;
  nodeCount: number;
  onSubmit: () => Promise<void>;
  onClose: () => void;
}) {
  const { busy, run } = useSubmit(onClose);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>「{name}」を削除しますか？</DialogTitle>
          <DialogDescription>
            図の中の{nodeCount}個の要素と矢印、付箋が消え、元に戻せません。オブジェクトの登録は残ります。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            やめる
          </Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void run(onSubmit)}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            削除する
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
