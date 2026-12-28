'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';
import type { TaskDependency, TaskDependencyType } from '@/lib/tasks';
import { NumberField } from './fields';

export const DEPENDENCY_TYPES: Array<{ value: TaskDependencyType; label: string }> = [
  { value: 'FS', label: '終了したら開始（FS）' },
  { value: 'SS', label: '開始したら開始（SS）' },
  { value: 'FF', label: '終了したら終了（FF）' },
  { value: 'SF', label: '開始したら終了（SF）' },
];

/** 依存タイプとラグの編集欄（矢印のメニューと詳細パネルで共通）。 */
export function DependencyFields({
  dep,
  disabled,
  onChange,
}: {
  dep: TaskDependency;
  disabled: boolean;
  onChange: (dep: TaskDependency) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <select
        value={dep.type ?? 'FS'}
        disabled={disabled}
        aria-label="依存タイプ"
        onChange={(e) => onChange({ ...dep, type: e.target.value as TaskDependencyType })}
        className="min-w-0 flex-1 rounded border border-gray-300 bg-white px-1.5 py-1 text-xs text-gray-700"
      >
        {DEPENDENCY_TYPES.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </select>
      <label className="flex shrink-0 items-center gap-1 text-xs text-gray-500" title="間を空ける日数。マイナスは前倒し">
        ラグ
        <NumberField
          value={dep.lagDays ?? 0}
          min={-365}
          max={365}
          required
          disabled={disabled}
          label="ラグ（日）"
          onCommit={(v) => onChange({ ...dep, lagDays: Math.round(v ?? 0) })}
          className="w-14 rounded border border-gray-300 px-1.5 py-1"
        />
        日
      </label>
    </div>
  );
}

/** 矢印をクリックしたときに出る、依存の編集メニュー。 */
export function DependencyMenu({
  dep,
  x,
  y,
  predecessor,
  successor,
  shortage,
  canEdit,
  onChange,
  onRemove,
  onClose,
}: {
  dep: TaskDependency;
  x: number;
  y: number;
  predecessor: string;
  successor: string;
  shortage: number | undefined;
  canEdit: boolean;
  onChange: (dep: TaskDependency) => void;
  onRemove: (dep: TaskDependency) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="依存の編集"
      className="fixed z-[90] w-80 rounded-md border border-gray-200 bg-white p-3 text-gray-800 shadow-lg"
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - 328)),
        top: Math.max(8, Math.min(y + 8, window.innerHeight - 170)),
      }}
    >
      <p className="mb-2 text-xs leading-relaxed text-gray-600">
        <span className="font-medium text-gray-800">{predecessor}</span> →{' '}
        <span className="font-medium text-gray-800">{successor}</span>
      </p>
      <DependencyFields dep={dep} disabled={!canEdit} onChange={onChange} />
      {shortage !== undefined && (
        <p className="mt-2 text-xs text-red-600">後続の日程が {shortage} 日早すぎます。</p>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={() => onRemove(dep)}
          className="mt-3 flex items-center gap-1 text-xs text-red-600 hover:underline"
        >
          <Trash2 className="h-3.5 w-3.5" />
          削除
        </button>
      )}
    </div>,
    document.body,
  );
}
