'use client';

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PickField } from '@/components/ui/pick-field';
import { useNotifyingRequest } from '@/hooks/use-notifying-request';
import { textOptions } from '@/lib/pick-options';

/** データ型の選択肢（サーバの ColumnDataType と同じ） */
const DATA_TYPES = [
  ['STRING', '文字列'],
  ['TEXT', '長い文字列'],
  ['INTEGER', '整数'],
  ['FLOAT', '小数'],
  ['BOOLEAN', '真偽'],
  ['DATE', '日付'],
  ['DATETIME', '日時'],
  ['JSON', 'JSON'],
  ['UUID', 'UUID'],
] as const;

export type EditableColumn = {
  id: string;
  name: string;
  displayName?: string | null;
  dataType: string;
  description?: string | null;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  isNullable: boolean;
  isUnique: boolean;
  foreignKeyTable?: string | null;
  foreignKeyColumn?: string | null;
};

const SELECT_CLASS =
  'h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-400 disabled:opacity-50';

export function ColumnEditDialog({
  tableId,
  column,
  tables,
  onSaved,
  onClose,
}: {
  tableId: string;
  column: EditableColumn;
  /** 外部キーの参照先の候補（同じプロジェクトのテーブルとカラム名） */
  tables: { name: string; columns: string[] }[];
  onSaved: () => void;
  onClose: () => void;
}) {
  const request = useNotifyingRequest();
  const [saving, setSaving] = useState(false);
  const saved = {
    displayName: column.displayName ?? '',
    description: column.description ?? '',
    dataType: column.dataType,
    isPrimaryKey: column.isPrimaryKey,
    isNullable: column.isNullable,
    isUnique: column.isUnique,
    foreignKeyTable: column.foreignKeyTable ?? '',
    foreignKeyColumn: column.foreignKeyColumn ?? '',
  };
  const [form, setForm] = useState(saved);
  const change = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const fkIncomplete = !!form.foreignKeyTable !== !!form.foreignKeyColumn;
  const fkColumns = tables.find((t) => t.name === form.foreignKeyTable)?.columns ?? [];

  const handleSave = async () => {
    const body: Record<string, unknown> = {};
    for (const key of Object.keys(form) as (keyof typeof form)[]) {
      if (form[key] !== saved[key]) body[key] = form[key] === '' ? null : form[key];
    }
    if (Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    const res = await request(
      'カラムを保存できませんでした',
      `tables/${tableId}/columns/${column.id}`,
      'PUT',
      body,
    );
    setSaving(false);
    if (!res) return;
    onSaved();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-gray-900">カラムを編集</DialogTitle>
          <DialogDescription className="text-gray-500">
            <code>{column.name}</code>
            。データベースから再解析すると、データ型・NULL可・キーはデータベースの内容で更新されます（表示名と説明は残ります）。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="column-display-name" className="text-gray-700">表示名</Label>
            <Input
              id="column-display-name"
              value={form.displayName}
              onChange={(e) => change({ displayName: e.target.value })}
              className="bg-white border-gray-300 text-gray-900"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="column-description" className="text-gray-700">説明</Label>
            <Input
              id="column-description"
              value={form.description}
              onChange={(e) => change({ description: e.target.value })}
              className="bg-white border-gray-300 text-gray-900"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="column-data-type" className="text-gray-700">データ型</Label>
            <select
              id="column-data-type"
              value={form.dataType}
              onChange={(e) => change({ dataType: e.target.value })}
              className={SELECT_CLASS}
            >
              {DATA_TYPES.map(([value, label]) => (
                <option key={value} value={value}>
                  {value}（{label}）
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isPrimaryKey}
                onChange={(e) =>
                  // 主キーは空にできない
                  change({
                    isPrimaryKey: e.target.checked,
                    ...(e.target.checked ? { isNullable: false } : {}),
                  })
                }
              />
              主キー
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isNullable}
                disabled={form.isPrimaryKey}
                onChange={(e) => change({ isNullable: e.target.checked })}
              />
              空（NULL）を許可
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.isUnique}
                onChange={(e) => change({ isUnique: e.target.checked })}
              />
              重複なし（一意）
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="column-fk-table" className="text-gray-700">参照先テーブル</Label>
              <PickField
                id="column-fk-table"
                label="参照先テーブル"
                options={textOptions(tables.map((t) => t.name), form.foreignKeyTable)}
                value={form.foreignKeyTable}
                onChange={(name) => change({ foreignKeyTable: name, foreignKeyColumn: '' })}
                emptyLabel="なし（外部キーではない）"
                className="min-h-10"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="column-fk-column" className="text-gray-700">参照先カラム</Label>
              <PickField
                id="column-fk-column"
                label="参照先カラム"
                options={textOptions(fkColumns, form.foreignKeyColumn)}
                value={form.foreignKeyColumn}
                disabled={!form.foreignKeyTable}
                onChange={(name) => change({ foreignKeyColumn: name })}
                emptyLabel="選択してください"
                className="min-h-10"
              />
            </div>
          </div>
          {fkIncomplete && (
            <p className="text-xs text-amber-700">外部キーにするには、参照先のカラムも選択してください。</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            キャンセル
          </Button>
          <Button
            onClick={() => void handleSave()}
            disabled={saving || fkIncomplete}
            className="bg-blue-600 hover:bg-blue-700"
          >
            {saving && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
