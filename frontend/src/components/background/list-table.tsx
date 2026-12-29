'use client';

import { ListTree } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { periodColumn, type PeriodPreset } from '@/components/ui/period-panel';
import { SheetTable, type SheetChange, type SheetColumn } from '@/components/ui/sheet-table';
import type { CharterListRow, CharterListSpec } from '@/lib/charter-lists';
import { AutosaveText } from './autosave-text';
import { SMALL_BUTTON, SubHead } from './sub-head';

/** まとめと小項目のリスト。1件を1行で書く。前からの文章があれば上に出し、1回で行に変えられる。 */
export function ListTable({
  list: { key, label, hint, fields },
  rows,
  text,
  phases,
  action,
  footer,
  onChange,
  onDelete,
  onText,
  onConvert,
}: {
  list: CharterListSpec;
  rows: readonly CharterListRow[];
  /** まだリストに移していない、前からの文章 */
  text?: string;
  /** 時期として選べる、ロードマップのフェーズ */
  phases: readonly PeriodPreset[];
  /** 見出しの右に置くボタン */
  action?: React.ReactNode;
  footer?: (columns: number) => React.ReactNode;
  onChange: (changes: SheetChange[]) => void;
  onDelete: (ids: string[]) => void;
  onText: (text: string) => void;
  onConvert: () => void;
}) {
  const { canEdit } = useReadOnly();
  const columns: SheetColumn[] = fields.map((field) => (field.key === 'timing' ? periodColumn({ ...field }, phases) : { ...field }));
  return (
    <div id={key} className="min-w-0 space-y-1.5 lg:scroll-mt-6">
      <SubHead title={label} hint={hint}>{action}</SubHead>
      {text && (
        <section aria-label={`記入済みの${label}`} className="space-y-1.5 rounded-md border border-gray-200 bg-gray-50 p-2">
          <AutosaveText label={`${label}の文章`} value={text} onSave={onText} />
          {canEdit && (
            <button type="button" onClick={onConvert} title="見出し・箇条書き・文ごとに行を分けます。⌘Z（Ctrl+Z）で元に戻せます" className={SMALL_BUTTON}>
              <ListTree className="h-3.5 w-3.5" aria-hidden="true" />
              リストに変換
            </button>
          )}
        </section>
      )}
      {(canEdit || rows.length > 0 || !text) && (
        <SheetTable title={label} hideTitle hideHint tableId={`charter-${key}`} minWidth="40rem" minRows={3} columns={columns} rows={rows} onChange={onChange} onDelete={onDelete} footer={footer} />
      )}
    </div>
  );
}
