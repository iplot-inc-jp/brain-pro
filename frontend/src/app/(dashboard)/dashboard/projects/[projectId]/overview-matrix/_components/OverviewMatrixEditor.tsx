'use client';

/**
 * 俯瞰思考（俯瞰マトリクス）エディタ本体。
 *
 * CRUOA マトリクス（CruoaMatrix）のツールバー / dirty 保存 / トグルチップ / 診断 UX を
 * 移植（直接共用はしない）。表のセル結合（rowSpan/colSpan）は純関数
 * `buildMatrixLayout(axes, cells)` のレンダープランに完全に従ってレンダーする
 * （span をインラインで再計算しない）。
 *
 * 状態:
 *   - axes: 編集可能な軸配列。各軸項目は crypto.randomUUID() の安定 id を持ち、
 *           セルはこの id で軸項目を参照する（ラベル改名で孤児化しない）。
 *   - cells: (rowItemId|colItemId|layerItemId) をキーにした Record。
 *           セルが未生成のときは初回編集で生成する。保存時は現在の軸項目グリッドに
 *           属する全セルを replace-all で送る。
 *
 * セルモード:
 *   - TEXT  : クリックでインラインのテキスト編集。
 *   - TAGS  : tagOptions のチップを複数トグル → "C/R/U" のスラッシュ連結で保存。
 *   - SYMBOL: tagOptions から単一値を選択（クリックで巡回）。
 *
 * グレーアウト（非該当）:
 *   - 各セルの ⊘ で isApplicable をトグル。false のとき灰背景＋「─」＋理由入力。
 *   - 行/列/第3軸 見出しの ⊘ はそのスライスの全セルへ isApplicable=false を展開保存する
 *     （クライアント側で各セルにフラグを書く）。
 */

import { ResizableTable } from '@/components/ui/resizable-table';
import { useState, useMemo, useCallback } from 'react';
import { Button } from '@/components/ui/button';
import { CanvasPage, SEGMENTED, ToolButton, segmentClass } from '@/components/ui/canvas-page';
import { EditPanel, LabelGrid, type EditSection } from '@/components/ui/edit-panel';
import { HeaderMenuAction } from '@/components/ui/header-menu';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useReadOnly } from '@/components/read-only-context';
import {
  Plus,
  Trash2,
  Save,
  Loader2,
  Check,
  Download,
  Pencil,
  Printer,
  Ban,
} from 'lucide-react';
import {
  overviewMatrixApi,
  type OverviewMatrixSnapshot,
  type OverviewMatrixCell,
  type CellMode,
  type AxisSide,
  type TagOption,
} from '@/lib/overview-matrix';
import {
  buildMatrixLayout,
  type HeaderCell,
} from '@/lib/overview-matrix-layout';
import {
  cellKey,
  foldLayers,
  moveCellsToLayer,
  type CellKey,
  type CellMap,
} from '@/lib/overview-matrix-cells';

// ---------------------------------------------------------------------------
// 内部の編集用型
// ---------------------------------------------------------------------------

type EditAxisItem = {
  id: string;
  label: string;
  order: number;
  sourceType: string;
  sourceId: string | null;
};

type EditAxis = {
  axisIndex: number;
  name: string;
  side: AxisSide;
  items: EditAxisItem[];
};

const CELL_MODES: { mode: CellMode; label: string }[] = [
  { mode: 'TEXT', label: '自由記述' },
  { mode: 'TAGS', label: 'タグ' },
  { mode: 'SYMBOL', label: '記号' },
];

// 既定のタグ凡例（TAGS/SYMBOL に切替えたとき tagOptions が空なら使う）。
const DEFAULT_TAG_OPTIONS: TagOption[] = [
  { key: '○', label: '対応', color: '#16a34a' },
  { key: '△', label: '一部', color: '#d97706' },
  { key: '×', label: '不可', color: '#dc2626' },
];

/** 見出しの「非該当」ボタン。ふだんは隠し、その見出しに触れたときだけ出す（タッチ画面では常に出す）。 */
const BAN_BUTTON =
  '-mr-4 ml-0.5 rounded p-0.5 text-gray-400 opacity-0 transition-opacity hover:bg-gray-200 hover:text-gray-700 focus-visible:opacity-100 group-hover/head:opacity-100 [@media(hover:none)]:opacity-100 print:hidden';

// ---------------------------------------------------------------------------
// 初期化ヘルパー
// ---------------------------------------------------------------------------

function snapshotToAxes(snapshot: OverviewMatrixSnapshot): EditAxis[] {
  const axes = [...snapshot.axes]
    .sort((a, b) => a.axisIndex - b.axisIndex)
    .map<EditAxis>((a) => ({
      axisIndex: a.axisIndex,
      name: a.name,
      side: a.side ?? 'COL',
      items: [...a.items]
        .sort((x, y) => (x.order ?? 0) - (y.order ?? 0))
        .map((it) => ({
          id: it.id,
          label: it.label,
          order: it.order ?? 0,
          sourceType: it.sourceType ?? 'FREE',
          sourceId: it.sourceId ?? null,
        })),
    }));
  // 行(0)・列(1)が無ければ空ひな形を補完（防御的）。
  if (!axes.some((a) => a.axisIndex === 0)) {
    axes.unshift({ axisIndex: 0, name: '行', side: 'COL', items: [] });
  }
  if (!axes.some((a) => a.axisIndex === 1)) {
    axes.push({ axisIndex: 1, name: '列', side: 'COL', items: [] });
  }
  return axes.sort((a, b) => a.axisIndex - b.axisIndex);
}

function snapshotToCells(snapshot: OverviewMatrixSnapshot): CellMap {
  const map: CellMap = {};
  for (const c of snapshot.cells) {
    map[cellKey(c.rowItemId, c.colItemId, c.layerItemId)] = {
      rowItemId: c.rowItemId,
      colItemId: c.colItemId,
      layerItemId: c.layerItemId ?? null,
      value: c.value ?? null,
      note: c.note ?? null,
      isApplicable: c.isApplicable ?? true,
      reason: c.reason ?? null,
    };
  }
  return map;
}

function makeBlankCell(
  rowItemId: string,
  colItemId: string,
  layerItemId: string | null,
): OverviewMatrixCell {
  return {
    rowItemId,
    colItemId,
    layerItemId,
    value: null,
    note: null,
    isApplicable: true,
    reason: null,
  };
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

// ---------------------------------------------------------------------------
// エディタ本体
// ---------------------------------------------------------------------------

export function OverviewMatrixEditor({
  matrixId,
  snapshot,
  backHref,
}: {
  matrixId: string;
  snapshot: OverviewMatrixSnapshot;
  backHref: string;
}) {
  const { canEdit } = useReadOnly();

  const [name, setName] = useState(snapshot.matrix.name);
  const [purpose, setPurpose] = useState(snapshot.matrix.purpose ?? '');
  const [cellMode, setCellMode] = useState<CellMode>(snapshot.matrix.cellMode);
  const [tagOptions, setTagOptions] = useState<TagOption[]>(
    snapshot.matrix.tagOptions ?? [],
  );
  const [axes, setAxes] = useState<EditAxis[]>(() => snapshotToAxes(snapshot));
  const [cells, setCells] = useState<CellMap>(() => snapshotToCells(snapshot));

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // インライン編集中のセル（TEXT モード）。
  const [editingCell, setEditingCell] = useState<CellKey | null>(null);

  const hasGrid =
    axes.filter((a) => a.axisIndex < 2).every((a) => a.items.length > 0);
  // 行・列・凡例などの設定。ふだんは隠し、表がまだ無いときだけはじめから開く
  const [settingsOpen, setSettingsOpen] = useState(!hasGrid);

  const markDirty = useCallback(() => {
    setDirty(true);
    setSavedAt(null);
  }, []);

  // ---- レンダープラン（セル結合はここで決まり切る） ----
  const layout = useMemo(
    () =>
      buildMatrixLayout(
        // buildMatrixLayout は OverviewMatrixAxis 型を期待するが、編集用 EditAxis は
        // 必要なフィールド（axisIndex/name/side/items{id,label,order}）を満たす上位互換。
        axes.map((a) => ({
          id: `axis-${a.axisIndex}`,
          axisIndex: a.axisIndex,
          name: a.name,
          side: a.side,
          items: a.items,
        })),
        Object.values(cells),
      ),
    [axes, cells],
  );

  const rowAxis = axes.find((a) => a.axisIndex === 0);
  const colAxis = axes.find((a) => a.axisIndex === 1);
  const layerAxis = axes.find((a) => a.axisIndex === 2);

  // ---- 軸操作 -----------------------------------------------------------

  const updateAxisName = (axisIndex: number, value: string) => {
    setAxes((prev) =>
      prev.map((a) => (a.axisIndex === axisIndex ? { ...a, name: value } : a)),
    );
    markDirty();
  };

  const updateAxisSide = (axisIndex: number, side: AxisSide) => {
    setAxes((prev) =>
      prev.map((a) => (a.axisIndex === axisIndex ? { ...a, side } : a)),
    );
    markDirty();
  };

  const addItems = (axisIndex: number, labels: string[]) => {
    const added = labels.map((label) => ({
      id: crypto.randomUUID(),
      label,
      order: 0,
      sourceType: 'FREE',
      sourceId: null,
    }));
    setAxes((prev) =>
      prev.map((a) =>
        a.axisIndex === axisIndex
          ? { ...a, items: [...a.items, ...added].map((it, i) => ({ ...it, order: i })) }
          : a,
      ),
    );
    // 第3軸の最初の項目には、いま表に出ている2軸のセルを引き継ぐ
    if (axisIndex === 2 && layerAxis?.items.length === 0) {
      setCells((prev) => moveCellsToLayer(prev, added[0].id));
    }
    markDirty();
  };

  const updateItemLabel = (axisIndex: number, itemId: string, label: string) => {
    setAxes((prev) =>
      prev.map((a) =>
        a.axisIndex === axisIndex
          ? {
              ...a,
              items: a.items.map((it) =>
                it.id === itemId ? { ...it, label } : it,
              ),
            }
          : a,
      ),
    );
    markDirty();
  };

  const deleteItem = (axisIndex: number, itemId: string) => {
    // 第3軸の最後の1項目を消すと2軸の表に戻るので、セルの内容は残す
    const lastLayer = axisIndex === 2 && layerAxis?.items.length === 1;
    setAxes((prev) =>
      prev.map((a) =>
        a.axisIndex === axisIndex
          ? {
              ...a,
              items: a.items
                .filter((it) => it.id !== itemId)
                .map((it, i) => ({ ...it, order: i })),
            }
          : a,
      ),
    );
    // この項目を参照するセルを掃除。
    setCells((prev) => {
      if (lastLayer) return foldLayers(prev, [itemId]).cells;
      const next: CellMap = {};
      for (const [k, c] of Object.entries(prev)) {
        if (
          c.rowItemId === itemId ||
          c.colItemId === itemId ||
          c.layerItemId === itemId
        ) {
          continue;
        }
        next[k] = c;
      }
      return next;
    });
    markDirty();
  };

  const moveItem = (axisIndex: number, itemId: string, dir: -1 | 1) => {
    setAxes((prev) =>
      prev.map((a) => {
        if (a.axisIndex !== axisIndex) return a;
        const idx = a.items.findIndex((it) => it.id === itemId);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= a.items.length) return a;
        const items = [...a.items];
        [items[idx], items[target]] = [items[target], items[idx]];
        return { ...a, items: items.map((it, i) => ({ ...it, order: i })) };
      }),
    );
    markDirty();
  };

  // 第3軸の追加 / 削除（v1 は 2 or 3 軸）。
  const addThirdAxis = (side: AxisSide) => {
    if (layerAxis) return;
    setAxes((prev) => [
      ...prev,
      { axisIndex: 2, name: '第3軸', side, items: [] },
    ]);
    markDirty();
  };

  const removeThirdAxis = () => {
    if (!layerAxis) return;
    // 行×列ごとに、内容のある最初の層のセルを2軸の表へ引き継ぐ。
    const folded = foldLayers(
      cells,
      layerAxis.items.map((it) => it.id),
    );
    if (
      folded.dropped > 0 &&
      !confirm(
        `第3軸を外すと、同じ行×列に重なる ${folded.dropped} 件のセルの内容が消えます。よろしいですか？`,
      )
    ) {
      return;
    }
    setAxes((prev) => prev.filter((a) => a.axisIndex !== 2));
    setCells(folded.cells);
    markDirty();
  };

  // ---- セル操作 ---------------------------------------------------------

  // 指定座標のセルを取得（無ければ undefined）。
  const getCell = useCallback(
    (rowItemId: string, colItemId: string, layerItemId: string | null) =>
      cells[cellKey(rowItemId, colItemId, layerItemId)],
    [cells],
  );

  // セルを更新（無ければ生成）するヘルパー。
  const patchCell = useCallback(
    (
      rowItemId: string,
      colItemId: string,
      layerItemId: string | null,
      patch: Partial<OverviewMatrixCell>,
    ) => {
      setCells((prev) => {
        const key = cellKey(rowItemId, colItemId, layerItemId);
        const base =
          prev[key] ?? makeBlankCell(rowItemId, colItemId, layerItemId);
        return { ...prev, [key]: { ...base, ...patch } };
      });
      markDirty();
    },
    [markDirty],
  );

  const setCellValue = (
    rowItemId: string,
    colItemId: string,
    layerItemId: string | null,
    value: string,
  ) => {
    patchCell(rowItemId, colItemId, layerItemId, {
      value: value === '' ? null : value,
    });
  };

  // TAGS: tagOptions のキーをスラッシュ連結でトグル。
  const toggleTag = (
    rowItemId: string,
    colItemId: string,
    layerItemId: string | null,
    key: string,
  ) => {
    const cur = getCell(rowItemId, colItemId, layerItemId);
    const tags = (cur?.value ?? '')
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean);
    const next = tags.includes(key)
      ? tags.filter((t) => t !== key)
      : [...tags, key];
    // tagOptions の並び順に正規化。
    const ordered = tagOptions
      .map((o) => o.key)
      .filter((k) => next.includes(k));
    setCellValue(rowItemId, colItemId, layerItemId, ordered.join('/'));
  };

  // SYMBOL: 単一値（クリックで巡回 → 空に戻る）。
  const cycleSymbol = (
    rowItemId: string,
    colItemId: string,
    layerItemId: string | null,
  ) => {
    const cur = getCell(rowItemId, colItemId, layerItemId)?.value ?? '';
    const keys = tagOptions.map((o) => o.key);
    const idx = keys.indexOf(cur);
    // 空 → 最初 → ... → 最後 → 空
    const nextVal = idx < 0 ? keys[0] ?? '' : keys[idx + 1] ?? '';
    setCellValue(rowItemId, colItemId, layerItemId, nextVal);
  };

  // セル単体のグレーアウトトグル。
  const toggleCellApplicable = (
    rowItemId: string,
    colItemId: string,
    layerItemId: string | null,
  ) => {
    const cur = getCell(rowItemId, colItemId, layerItemId);
    patchCell(rowItemId, colItemId, layerItemId, {
      isApplicable: !(cur?.isApplicable ?? true),
    });
  };

  // 見出し（行/列/第3軸）の一括グレーアウト。スライス内の全セルに isApplicable=false を展開保存。
  const grayOutSlice = (kind: 'row' | 'col' | 'layer', itemId: string) => {
    if (!canEdit) return;
    const rowItems = rowAxis?.items ?? [];
    const colItems = colAxis?.items ?? [];
    const layerItems = layerAxis?.items ?? [];
    const triples: { r: string; c: string; l: string | null }[] = [];
    const layerSpan: (string | null)[] =
      layerItems.length > 0 ? layerItems.map((it) => it.id) : [null];

    if (kind === 'row') {
      for (const c of colItems)
        for (const l of layerSpan) triples.push({ r: itemId, c: c.id, l });
    } else if (kind === 'col') {
      for (const r of rowItems)
        for (const l of layerSpan) triples.push({ r: r.id, c: itemId, l });
    } else {
      for (const r of rowItems)
        for (const c of colItems) triples.push({ r: r.id, c: c.id, l: itemId });
    }
    // このスライスが既に全て非該当なら、トグルで戻す（再該当）。
    const allOff = triples.every(
      (t) => getCell(t.r, t.c, t.l)?.isApplicable === false,
    );
    setCells((prev) => {
      const next = { ...prev };
      for (const t of triples) {
        const key = cellKey(t.r, t.c, t.l);
        const base = next[key] ?? makeBlankCell(t.r, t.c, t.l);
        next[key] = { ...base, isApplicable: allOff };
      }
      return next;
    });
    markDirty();
  };

  // ---- tagOptions（凡例）編集 ------------------------------------------

  const addTagOption = () => {
    setTagOptions((prev) => [...prev, { key: '', label: '', color: '#64748b' }]);
    markDirty();
  };

  const updateTagOption = (
    idx: number,
    patch: Partial<TagOption>,
  ) => {
    setTagOptions((prev) =>
      prev.map((o, i) => (i === idx ? { ...o, ...patch } : o)),
    );
    markDirty();
  };

  const deleteTagOption = (idx: number) => {
    setTagOptions((prev) => prev.filter((_, i) => i !== idx));
    markDirty();
  };

  const changeCellMode = (mode: CellMode) => {
    setCellMode(mode);
    if ((mode === 'TAGS' || mode === 'SYMBOL') && tagOptions.length === 0) {
      setTagOptions(DEFAULT_TAG_OPTIONS);
    }
    markDirty();
  };

  // ---- 保存（replace-all） ---------------------------------------------

  // 現在の軸項目グリッドに属する全セルを列挙（未生成は空セルとして送る）。
  const collectAllCells = useCallback((): OverviewMatrixCell[] => {
    const rowItems = rowAxis?.items ?? [];
    const colItems = colAxis?.items ?? [];
    const layerItems = layerAxis?.items ?? [];
    const layerSpan: (string | null)[] =
      layerItems.length > 0 ? layerItems.map((it) => it.id) : [null];
    const out: OverviewMatrixCell[] = [];
    for (const r of rowItems) {
      for (const c of colItems) {
        for (const l of layerSpan) {
          const existing = cells[cellKey(r.id, c.id, l)];
          out.push(existing ?? makeBlankCell(r.id, c.id, l));
        }
      }
    }
    return out;
  }, [rowAxis, colAxis, layerAxis, cells]);

  const handleSave = async () => {
    if (!canEdit) return;
    setSaving(true);
    setError(null);
    try {
      const allCells = collectAllCells();
      const updated = await overviewMatrixApi.replace(matrixId, {
        name: name.trim(),
        purpose: purpose.trim() || null,
        cellMode,
        tagOptions:
          cellMode === 'TEXT'
            ? tagOptions.length > 0
              ? tagOptions
              : null
            : tagOptions,
        axes: axes.map((a) => ({
          axisIndex: a.axisIndex,
          name: a.name,
          side: a.side,
          items: a.items.map((it, i) => ({
            id: it.id,
            label: it.label,
            order: i,
            sourceType: it.sourceType,
            sourceId: it.sourceId,
          })),
        })),
        cells: allCells.map((c) => ({
          rowItemId: c.rowItemId,
          colItemId: c.colItemId,
          layerItemId: c.layerItemId,
          value: c.value,
          note: c.note,
          isApplicable: c.isApplicable,
          reason: c.reason,
        })),
      });
      // 保存後の正規化済みスナップショットで状態を更新（孤児掃除等を反映）。
      setAxes(snapshotToAxes(updated));
      setCells(snapshotToCells(updated));
      setName(updated.matrix.name);
      setPurpose(updated.matrix.purpose ?? '');
      setCellMode(updated.matrix.cellMode);
      setTagOptions(updated.matrix.tagOptions ?? []);
      setDirty(false);
      setSavedAt(Date.now());
    } catch (err) {
      console.error('Failed to save overview matrix:', err);
      setError('保存に失敗しました');
    } finally {
      setSaving(false);
    }
  };

  // ---- CSV エクスポート -------------------------------------------------

  const handleCsvDownload = () => {
    const lines: string[] = [];
    // ヘッダー行（レンダープランの headerCells を colSpan ぶん展開）。
    for (const hrow of layout.headerCells) {
      const cellsOut: string[] = [];
      for (const h of hrow) {
        cellsOut.push(csvEscape(h.label));
        for (let i = 1; i < h.colSpan; i++) cellsOut.push('');
      }
      lines.push(cellsOut.join(','));
    }
    // ボディ行。
    for (const brow of layout.bodyRows) {
      const cellsOut: string[] = [];
      if (brow.rowSpanForRowHeader > 0) cellsOut.push(csvEscape(brow.rowLabel));
      else cellsOut.push('');
      if (brow.layerHeader) cellsOut.push(csvEscape(brow.layerHeader.label));
      for (const ref of brow.cells) {
        const cell = layout.cellAt(ref.rowItemId, ref.colItemId, ref.layerItemId);
        if (cell && cell.isApplicable === false) cellsOut.push('─');
        else cellsOut.push(csvEscape(cell?.value ?? ''));
      }
      lines.push(cellsOut.join(','));
    }
    const csv = '﻿' + lines.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${(name || 'overview-matrix').replace(/[\\/:*?"<>|]/g, '_')}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  // ---- 監査（未定 / 非該当） -------------------------------------------

  const audit = useMemo(() => {
    const all = collectAllCells();
    let undefinedCount = 0;
    let inapplicableCount = 0;
    for (const c of all) {
      if (c.isApplicable === false) inapplicableCount++;
      else if (!c.value || c.value.trim() === '') undefinedCount++;
    }
    return { total: all.length, undefinedCount, inapplicableCount };
  }, [collectAllCells]);

  // ---- レンダリングヘルパー（セル本体） --------------------------------

  const renderCellBody = (
    rowItemId: string,
    colItemId: string,
    layerItemId: string | null,
  ) => {
    const key = cellKey(rowItemId, colItemId, layerItemId);
    const cell = cells[key];
    const applicable = cell?.isApplicable ?? true;
    const value = cell?.value ?? '';

    if (!applicable) {
      return (
        <div className="space-y-1">
          <div className="text-center text-gray-400 select-none">─</div>
          {canEdit && (
            <Input
              value={cell?.reason ?? ''}
              onChange={(e) =>
                patchCell(rowItemId, colItemId, layerItemId, {
                  reason: e.target.value || null,
                })
              }
              placeholder="非該当の理由"
              className="h-6 border-transparent bg-transparent text-[11px] text-gray-500 hover:border-gray-200 focus:bg-white"
            />
          )}
          {!canEdit && cell?.reason && (
            <div className="text-[11px] text-gray-400">{cell.reason}</div>
          )}
        </div>
      );
    }

    if (cellMode === 'TEXT') {
      const isEditing = editingCell === key;
      if (isEditing && canEdit) {
        return (
          <textarea
            autoFocus
            value={value}
            onChange={(e) =>
              setCellValue(rowItemId, colItemId, layerItemId, e.target.value)
            }
            onBlur={() => setEditingCell(null)}
            rows={2}
            className="w-full resize-y rounded border border-blue-300 bg-white p-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
          />
        );
      }
      return (
        <button
          type="button"
          onClick={() => canEdit && setEditingCell(key)}
          className="min-h-[28px] w-full whitespace-pre-wrap break-words rounded px-1 py-0.5 text-left text-xs hover:bg-blue-50/60"
        >
          {value ? (
            <span className="text-gray-800">{value}</span>
          ) : (
            <span className="text-gray-300">?</span>
          )}
        </button>
      );
    }

    if (cellMode === 'TAGS') {
      const selected = value
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
      return (
        <div className="flex flex-wrap items-center justify-center gap-0.5">
          {tagOptions.length === 0 ? (
            <span className="text-[11px] text-gray-300">凡例なし</span>
          ) : (
            tagOptions.map((o) => {
              const on = selected.includes(o.key);
              return (
                <button
                  key={o.key || o.label}
                  type="button"
                  disabled={!canEdit}
                  onClick={() => toggleTag(rowItemId, colItemId, layerItemId, o.key)}
                  title={o.label}
                  className="inline-flex h-6 min-w-6 items-center justify-center rounded border px-1 text-[11px] font-bold transition-colors disabled:cursor-default"
                  style={
                    on
                      ? {
                          backgroundColor: (o.color ?? '#64748b') + '22',
                          borderColor: o.color ?? '#64748b',
                          color: o.color ?? '#334155',
                        }
                      : { borderColor: '#e5e7eb', color: '#cbd5e1' }
                  }
                >
                  {o.key || '?'}
                </button>
              );
            })
          )}
          {selected.length === 0 && tagOptions.length > 0 && (
            <span className="ml-0.5 text-[11px] text-gray-300">?</span>
          )}
        </div>
      );
    }

    // SYMBOL
    const opt = tagOptions.find((o) => o.key === value);
    return (
      <button
        type="button"
        disabled={!canEdit}
        onClick={() => cycleSymbol(rowItemId, colItemId, layerItemId)}
        title={opt ? opt.label : 'クリックで選択'}
        className="inline-flex h-7 w-full items-center justify-center rounded text-base font-bold hover:bg-blue-50/60 disabled:cursor-default"
        style={opt?.color ? { color: opt.color } : undefined}
      >
        {value ? value : <span className="text-gray-300 text-xs">?</span>}
      </button>
    );
  };

  // 見出しセル（th）の ⊘ ボタン（kind に応じてスライス一括）。
  const headerGrayButton = (h: HeaderCell) => {
    if (!canEdit) return null;
    if (h.kind === 'col' && h.colItemId) {
      return (
        <button
          type="button"
          onClick={() => grayOutSlice('col', h.colItemId!)}
          title="この列を一括で非該当/該当に切替"
          className={BAN_BUTTON}
        >
          <Ban className="h-3 w-3" />
        </button>
      );
    }
    if (h.kind === 'layer' && h.layerItemId) {
      return (
        <button
          type="button"
          onClick={() => grayOutSlice('layer', h.layerItemId!)}
          title="この第3軸スライスを一括で非該当/該当に切替"
          className={BAN_BUTTON}
        >
          <Ban className="h-3 w-3" />
        </button>
      );
    }
    return null;
  };

  // ---- 設定（「編集」で開く面） ------------------------------------------

  const axisSection = (axis: EditAxis, kind: string): EditSection => ({
    key: `axis-${axis.axisIndex}`,
    title: axis.axisIndex === 2 ? kind : `${kind}（${axis.name || '名前なし'}）`,
    count: axis.items.length,
    content: (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-gray-600">
          <label className="flex items-center gap-2">
            見出し
            <Input
              value={axis.name}
              onChange={(e) => updateAxisName(axis.axisIndex, e.target.value)}
              className="h-8 w-52 bg-white text-sm"
            />
          </label>
          {axis.axisIndex === 2 && (
            <>
              <span className="flex items-center gap-2">
                置く場所
                <span role="group" aria-label="3つ目の軸を置く場所" className={SEGMENTED}>
                  {(['COL', 'ROW'] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      aria-pressed={axis.side === side}
                      onClick={() => updateAxisSide(2, side)}
                      className={segmentClass(axis.side === side)}
                    >
                      {side === 'COL' ? '列を分ける' : '行を分ける'}
                    </button>
                  ))}
                </span>
              </span>
              <Button variant="ghost" size="sm" onClick={removeThirdAxis} className="h-8 px-2 text-xs text-red-700">
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                この軸をやめる
              </Button>
            </>
          )}
        </div>
        <LabelGrid
          itemName={kind}
          items={axis.items}
          onChange={(id, label) => updateItemLabel(axis.axisIndex, id, label)}
          onAdd={(labels) => addItems(axis.axisIndex, labels)}
          onRemove={(id) => deleteItem(axis.axisIndex, id)}
          onMove={(id, dir) => moveItem(axis.axisIndex, id, dir)}
        />
      </div>
    ),
  });

  const usesTags = cellMode === 'TAGS' || cellMode === 'SYMBOL';

  const sections: EditSection[] = [
    ...(rowAxis ? [axisSection(rowAxis, '行')] : []),
    ...(colAxis ? [axisSection(colAxis, '列')] : []),
    layerAxis
      ? axisSection(layerAxis, '3つ目の軸')
      : {
          key: 'axis-2',
          title: '3つ目の軸',
          hint: '使っていません',
          content: (
            <div className="flex flex-wrap items-center gap-2 text-xs text-gray-600">
              行と列に加えて、もう1つの分け方（時期・拠点など）を足せます。
              <Button variant="outline" size="sm" onClick={() => addThirdAxis('COL')} className="h-8 bg-white text-xs">
                <Plus className="mr-1 h-3.5 w-3.5" />
                列を分ける
              </Button>
              <Button variant="outline" size="sm" onClick={() => addThirdAxis('ROW')} className="h-8 bg-white text-xs">
                <Plus className="mr-1 h-3.5 w-3.5" />
                行を分ける
              </Button>
            </div>
          ),
        },
    {
      key: 'cells',
      title: 'マスの入れ方',
      count: usesTags ? tagOptions.length : undefined,
      content: (
        <div className="space-y-2">
          <div role="group" aria-label="マスの入れ方" className={SEGMENTED}>
            {CELL_MODES.map(({ mode, label }) => (
              <button
                key={mode}
                type="button"
                aria-pressed={cellMode === mode}
                onClick={() => changeCellMode(mode)}
                className={segmentClass(cellMode === mode)}
              >
                {label}
              </button>
            ))}
          </div>
          {usesTags && (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-3 gap-y-1.5">
              {tagOptions.map((o, idx) => (
                <li key={idx} className="flex items-center gap-1.5 rounded border border-gray-200 bg-white px-1.5">
                  <input
                    type="color"
                    value={o.color ?? '#64748b'}
                    onChange={(e) => updateTagOption(idx, { color: e.target.value })}
                    className="h-5 w-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                    aria-label={`選択肢 ${idx + 1} の色`}
                    title="色"
                  />
                  <input
                    value={o.key}
                    onChange={(e) => updateTagOption(idx, { key: e.target.value })}
                    aria-label={`選択肢 ${idx + 1} の記号`}
                    placeholder="記号"
                    className="h-8 w-14 min-w-0 border-r border-gray-200 bg-transparent text-sm focus:outline-none"
                  />
                  <input
                    value={o.label}
                    onChange={(e) => updateTagOption(idx, { label: e.target.value })}
                    aria-label={`選択肢 ${idx + 1} の意味`}
                    placeholder="意味"
                    className="h-8 min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => deleteTagOption(idx)}
                    className="shrink-0 rounded p-0.5 text-gray-500 hover:text-red-600"
                    aria-label={`選択肢「${o.label || o.key}」を削除`}
                    title="削除"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
              <li>
                <Button variant="ghost" size="sm" onClick={addTagOption} className="h-8 px-2 text-xs text-blue-700">
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  選択肢を追加
                </Button>
              </li>
            </ul>
          )}
        </div>
      ),
    },
    {
      key: 'matrix',
      title: '名前と目的',
      content: (
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="space-y-1">
            <Label htmlFor="matrix-name" className="text-xs text-gray-600">
              表の名前
            </Label>
            <Input
              id="matrix-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                markDirty();
              }}
              className="h-9 bg-white text-sm"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="matrix-purpose" className="text-xs text-gray-600">
              目的
            </Label>
            <Input
              id="matrix-purpose"
              value={purpose}
              onChange={(e) => {
                setPurpose(e.target.value);
                markDirty();
              }}
              placeholder="例: 変更の種類ごとに、必要な作業の抜けを防ぐ"
              className="h-9 bg-white text-sm"
            />
          </div>
        </div>
      ),
    },
  ];

  // ---- JSX --------------------------------------------------------------

  return (
    <CanvasPage
      title={
        <span className="truncate" title={purpose || name}>
          {name || '名前のない表'}
        </span>
      }
      help={purpose || undefined}
      backHref={backHref}
      backLabel="俯瞰思考一覧へ"
      tabs={
        usesTags && tagOptions.length > 0 ? (
          <ul aria-label="記号の意味" className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-600">
            {tagOptions.map((o, i) => (
              <li key={i} className="whitespace-nowrap">
                <span className="mr-1 font-bold" style={{ color: o.color ?? '#334155' }}>
                  {o.key}
                </span>
                {o.label}
              </li>
            ))}
          </ul>
        ) : undefined
      }
      actions={
        <>
          <span className="hidden whitespace-nowrap px-1 text-xs text-gray-500 xl:inline" title={`全${audit.total}マス`}>
            未記入 {audit.undefinedCount}・非該当 {audit.inapplicableCount}
          </span>
          {canEdit && (
            <ToolButton
              icon={Pencil}
              label="編集"
              showLabel="always"
              active={settingsOpen}
              aria-expanded={settingsOpen}
              onClick={() => setSettingsOpen((v) => !v)}
              title="行・列・選択肢・名前を編集"
              className="border border-gray-200"
            />
          )}
          {canEdit && (
            <Button
              size="sm"
              onClick={handleSave}
              disabled={saving}
              variant={dirty ? 'default' : 'outline'}
              title={dirty ? '保存していない変更があります' : undefined}
              className={`h-8 gap-1.5 px-2.5 text-xs ${dirty ? 'bg-blue-600 hover:bg-blue-700' : ''}`}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : savedAt && !dirty ? (
                <Check className="h-4 w-4" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {saving ? '保存中' : dirty ? '変更を保存' : savedAt ? '保存しました' : '保存'}
            </Button>
          )}
          <HeaderMenuAction label="CSVで保存" icon={Download} onSelect={handleCsvDownload} />
          <HeaderMenuAction label="印刷" icon={Printer} onSelect={() => window.print()} />
          <HowToPanel
            title="俯瞰マトリクスの使い方"
            steps={[
              'マスを押して入れます。記号の表では、押すたびに次の記号へ変わります。',
              '「編集」を押すと、行・列・3つ目の軸・選択肢・名前の設定がまとめて開きます。',
              '行や列は、入力して Enter で続けて足せます。表計算の列をコピーして貼り付けると、まとめて入ります。',
              '当てはまらないマスは、マスや見出しに触れると出る「⊘」で非該当にできます。',
              '変えたあとは「変更を保存」を押します。',
            ]}
          />
        </>
      }
      notice={
        error ? (
          <p role="alert" className="shrink-0 border-b border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">
            {error}
          </p>
        ) : null
      }
    >
      <div className="flex h-full flex-col print:block print:h-auto">
        {canEdit && settingsOpen && (
          <EditPanel label="表の設定" sections={sections} onClose={() => setSettingsOpen(false)} />
        )}
        <div className="min-h-0 flex-1 overflow-auto print:overflow-visible">
          {!hasGrid ? (
            <p className="p-8 text-center text-sm text-gray-600">
              {canEdit ? '行と列に名前を入れると、ここに表が出ます。' : 'この表には、まだ行と列がありません。'}
            </p>
          ) : (
            <ResizableTable tableId="overview-matrix-editor" className="w-full border-separate border-spacing-0 text-sm">
              <thead className="sticky top-0 z-20">
                {layout.headerCells.map((hrow, ri) => (
                  <tr key={ri} className="bg-gray-50">
                    {hrow.map((h, ci) => (
                      <th
                        key={ci}
                        colSpan={h.colSpan}
                        rowSpan={h.rowSpan}
                        className={`group/head border-b border-r border-gray-200 px-2 py-2 text-xs font-semibold text-gray-700 ${
                          h.kind === 'corner' || h.kind === 'rowAxisName'
                            ? 'sticky left-0 z-10 bg-gray-100 text-left'
                            : 'bg-gray-50 text-center'
                        }`}
                      >
                        <span className="inline-flex items-center">
                          {h.label || (
                            <span className="text-gray-300">（無名）</span>
                          )}
                          {headerGrayButton(h)}
                        </span>
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {layout.bodyRows.map((brow, ri) => (
                  <tr key={`${brow.rowItemId}-${ri}`} className="hover:bg-gray-50/40">
                    {/* 行見出し（rowSpanForRowHeader===0 のときは描かない） */}
                    {brow.rowSpanForRowHeader > 0 && (
                      <th
                        rowSpan={brow.rowSpanForRowHeader}
                        className="group/head sticky left-0 z-10 border-b border-r border-gray-200 bg-gray-50 px-2 py-1.5 text-left align-top text-xs font-semibold text-gray-700"
                      >
                        <span className="inline-flex items-center">
                          {brow.rowLabel || (
                            <span className="text-gray-300">（無名）</span>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => grayOutSlice('row', brow.rowItemId)}
                              title="この行を一括で非該当/該当に切替"
                              className={BAN_BUTTON}
                            >
                              <Ban className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      </th>
                    )}
                    {/* 3-axis-row の第3軸見出し（2 列目） */}
                    {brow.layerHeader && (
                      <th className="group/head border-b border-r border-gray-200 bg-gray-50 px-2 py-1.5 text-left text-xs font-medium text-gray-600">
                        <span className="inline-flex items-center">
                          {brow.layerHeader.label || (
                            <span className="text-gray-300">（無名）</span>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                grayOutSlice('layer', brow.layerHeader!.layerItemId)
                              }
                              title="この第3軸スライスを一括で非該当/該当に切替"
                              className={BAN_BUTTON}
                            >
                              <Ban className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      </th>
                    )}
                    {/* セル */}
                    {brow.cells.map((ref, ci) => {
                      const cell = cells[
                        cellKey(ref.rowItemId, ref.colItemId, ref.layerItemId)
                      ];
                      const applicable = cell?.isApplicable ?? true;
                      return (
                        <td
                          key={ci}
                          className={`group/cell relative border-b border-r border-gray-200 px-1.5 py-1 align-top ${
                            applicable ? '' : 'bg-gray-100'
                          }`}
                          style={{ minWidth: 120 }}
                        >
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() =>
                                toggleCellApplicable(
                                  ref.rowItemId,
                                  ref.colItemId,
                                  ref.layerItemId,
                                )
                              }
                              title={
                                applicable
                                  ? 'このセルを非該当（グレーアウト）にする'
                                  : 'このセルを該当に戻す'
                              }
                              className={`absolute right-0.5 top-0.5 z-[1] rounded p-0.5 text-gray-400 transition-opacity hover:text-gray-700 focus-visible:opacity-100 print:hidden ${
                                applicable
                                  ? 'opacity-0 group-hover/cell:opacity-100 [@media(hover:none)]:opacity-100'
                                  : ''
                              }`}
                            >
                              <Ban className="h-3 w-3" />
                            </button>
                          )}
                          {renderCellBody(
                            ref.rowItemId,
                            ref.colItemId,
                            ref.layerItemId,
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </ResizableTable>
          )}
        </div>
      </div>
    </CanvasPage>
  );
}
