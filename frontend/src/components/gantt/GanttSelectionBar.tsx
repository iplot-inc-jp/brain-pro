'use client';

import { Trash2, X } from 'lucide-react';
import { PICKER_FIELDS, type PickerField, type TaskFieldOptions, type TaskPatch } from './fields';
import { PropertyPicker } from './PropertyPicker';

const FIELDS: PickerField[] = ['status', 'assignee', 'epic', 'sprint', 'priority', 'issueType', 'milestone'];

/** 複数選択中に出る、まとめて編集するためのバー。 */
export function GanttSelectionBar({
  count,
  options,
  onApply,
  onDelete,
  onClear,
}: {
  count: number;
  options: TaskFieldOptions;
  onApply: (field: PickerField, patch: TaskPatch) => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="選択したタスクの一括編集"
      className="absolute bottom-4 left-1/2 z-40 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-lg [&>*]:shrink-0 border border-gray-200 bg-white px-2 py-1 shadow-xl"
    >
      <span className="px-2 text-xs font-medium text-blue-700">{count} 件を選択中</span>
      {FIELDS.map((field) => {
        const def = PICKER_FIELDS[field];
        return (
          <PropertyPicker
            key={field}
            label={`選択したタスクの${def.label}を変更`}
            // どの値とも一致させず、同じ値を選び直しても全件へ適用されるようにする。
            value={'\u0000'}
            options={def.options(options)}
            clearLabel={def.clearLabel}
            creatable={def.creatable}
            onChange={(v) => onApply(field, def.patch(v))}
            className="rounded px-2 py-1 text-xs text-gray-700"
          >
            {def.label}
          </PropertyPicker>
        );
      })}
      <button
        type="button"
        onClick={onDelete}
        title="選択したタスクを削除"
        aria-label="選択したタスクを削除"
        className="ml-1 rounded p-1 text-gray-500 hover:bg-red-50 hover:text-red-600"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onClear}
        title="選択を解除"
        aria-label="選択を解除"
        className="rounded p-1 text-gray-500 hover:bg-gray-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
