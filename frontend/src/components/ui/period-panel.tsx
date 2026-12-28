'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { choosePoint, formatPeriod, lastDay, monthPoint, parsePeriod, periodText, toUnit, type PeriodUnit } from '@/lib/period';
import { cn } from '@/lib/utils';
import { SEGMENTED, segmentClass } from './segmented';
import type { SheetColumn } from './sheet-columns';
import { PanelText, SidePanel } from './side-panel';

export interface PeriodPreset {
  name: string;
  period: string | null;
}

const NAV = 'rounded p-1 text-gray-600 hover:bg-gray-100';
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const two = (n: number) => String(n).padStart(2, '0');

interface Props {
  label: string;
  value: string;
  /** セルで打った文字。文字の欄に入れておく */
  typed?: string;
  /** 選べる期間（ロードマップのフェーズ） */
  presets?: readonly PeriodPreset[];
  onSave: (text: string) => void;
  onClose: () => void;
}

/** 時期を選ぶ。カレンダーで1回押すと時点、続けてもう1回押すと、いつからいつまで。文章でも書ける。 */
export function PeriodPanel(props: Props) {
  return (
    <SidePanel label={props.label} onClose={props.onClose}>
      {/* 別のセルへ移ったら、選びかけを引き継がない */}
      <PeriodPicker key={props.label} {...props} />
    </SidePanel>
  );
}

function PeriodPicker({ value, typed = '', presets = [], onSave }: Props) {
  const period = parsePeriod(value);
  const [unit, setUnit] = useState<PeriodUnit>(period?.unit ?? 'month');
  /** 1回目に選んだ所。次に選ぶと、そこまでの期間になる */
  const [start, setStart] = useState<string | null>(null);
  const [view, setView] = useState(() => {
    const [year, month] = (period?.from || period?.to || '').split('/').map(Number);
    const today = new Date();
    return { year: year || today.getFullYear(), month: month || today.getMonth() + 1 };
  });

  const save = (next: string) => {
    if (next !== value) onSave(next);
  };
  // 押したものを選ぶ前に、書きかけの文字を保存しない
  const keepText = (e: React.MouseEvent) => e.preventDefault();
  const choose = (point: string) => {
    save(formatPeriod(choosePoint(start, unit, point)));
    setStart(start === null ? point : null);
  };
  const change = (next: PeriodUnit) => {
    setUnit(next);
    setStart(null);
    if (period && period.unit !== next) save(formatPeriod(toUnit(period, next)));
  };
  const step = (by: number) => {
    const at = unit === 'month' ? new Date(view.year + by, view.month - 1) : new Date(view.year, view.month - 1 + by);
    setView({ year: at.getFullYear(), month: at.getMonth() + 1 });
  };

  const inUnit = period && toUnit(period, unit);
  const isIn = (point: string) => !!inUnit && (!inUnit.from || point >= inUnit.from) && (!inUnit.to || point <= inUnit.to);
  const isEdge = (point: string) => !!inUnit && (point === inUnit.from || point === inUnit.to);
  const cell = (point: string, name: string, shown: string) => (
    <button
      key={point}
      type="button"
      aria-label={name}
      aria-pressed={isIn(point)}
      onClick={() => choose(point)}
      className={cn('rounded py-1.5 text-center text-sm tabular-nums text-gray-800 hover:bg-gray-100', isIn(point) && 'bg-blue-50 text-blue-900 hover:bg-blue-100', isEdge(point) && 'bg-blue-600 font-medium text-white hover:bg-blue-700')}
    >
      {shown}
    </button>
  );
  const { year, month } = view;
  const withPeriod = presets.filter((preset) => preset.period);

  return (
    <div className="space-y-4">
      <div className="space-y-2" onMouseDown={keepText}>
        <div role="radiogroup" aria-label="単位" className={SEGMENTED}>
          {(['month', 'day'] as const).map((key) => (
            <button key={key} type="button" role="radio" aria-checked={unit === key} onClick={() => change(key)} className={segmentClass(unit === key)}>
              {key === 'month' ? '月' : '日'}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between">
          <button type="button" className={NAV} aria-label={unit === 'month' ? '前の年' : '前の月'} onClick={() => step(-1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="text-sm font-medium tabular-nums text-gray-900">{unit === 'month' ? `${year}年` : `${year}年${month}月`}</span>
          <button type="button" className={NAV} aria-label={unit === 'month' ? '次の年' : '次の月'} onClick={() => step(1)}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {unit === 'month' ? (
          <div className="grid grid-cols-4 gap-1">
            {Array.from({ length: 12 }, (_, i) => cell(monthPoint(year, i + 1), `${year}年${i + 1}月`, `${i + 1}月`))}
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-0.5">
            {WEEKDAYS.map((day) => <span key={day} aria-hidden="true" className="text-center text-xs text-gray-500">{day}</span>)}
            {Array.from({ length: new Date(year, month - 1, 1).getDay() }, (_, i) => <span key={`blank-${i}`} />)}
            {Array.from({ length: lastDay(year, month) }, (_, i) => cell(`${monthPoint(year, month)}/${two(i + 1)}`, `${year}年${month}月${i + 1}日`, String(i + 1)))}
          </div>
        )}
        <p role="status" className="text-xs text-gray-500">
          {start === null ? '開始、終了の順に選択します。' : '続けて終了を選択すると、期間になります。'}
        </p>
      </div>

      <PanelText label="文字で入力" value={value} typed={typed} placeholder="例：稼働の3か月後" onSave={(text) => save(periodText(text))} />

      {withPeriod.length > 0 && (
        <section aria-label="ロードマップから選択" className="space-y-1" onMouseDown={keepText}>
          <h3 className="text-xs font-medium text-gray-600">ロードマップから選択</h3>
          {withPeriod.map((preset) => (
            <button
              key={preset.name}
              type="button"
              onClick={() => {
                setStart(null);
                save(preset.period!);
              }}
              className="flex w-full items-baseline justify-between gap-2 rounded border border-gray-200 px-2.5 py-1.5 text-left text-sm text-gray-800 hover:bg-blue-50"
            >
              <span className="min-w-0 break-words">{preset.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-gray-500">{preset.period}</span>
            </button>
          ))}
        </section>
      )}

      {value && (
        <button type="button" onMouseDown={keepText} onClick={() => { setStart(null); save(''); }} className="rounded border border-gray-300 px-2.5 py-1 text-sm text-gray-700 hover:bg-gray-50">
          クリア
        </button>
      )}
    </div>
  );
}

/** 幅が足りないとき、日付の途中では折り返さない */
function PeriodLabel({ text }: { text: string }) {
  if (!parsePeriod(text)) return <>{text}</>;
  return (
    <>
      {text.match(/[^〜]*〜|[^〜]+/g)!.map((part) => (
        <span key={part} className="inline-block whitespace-nowrap">{part}</span>
      ))}
    </>
  );
}

/** 表の「時期」の列。セルを選ぶと、右側のパネルで選べる。 */
export function periodColumn(column: Omit<SheetColumn, 'custom' | 'choice'>, presets?: readonly PeriodPreset[]): SheetColumn {
  const textOf = (row: Record<string, unknown>) => String(row[column.key] ?? '');
  return {
    ...column,
    custom: {
      panel: true,
      text: textOf,
      fromText: (text) => ({ [column.key]: periodText(text) }),
      render: (row) => <PeriodLabel text={textOf(row)} />,
      editor: ({ row, label, typed, onSave, onClose }) => (
        <PeriodPanel label={label} value={textOf(row)} typed={typed} presets={presets} onSave={(text) => onSave({ [column.key]: text })} onClose={onClose} />
      ),
    },
  };
}
