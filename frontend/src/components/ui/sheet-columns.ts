import { fold, type PickOption, type PickOptions } from '@/components/ui/pick-field';

export type SheetRow = { id: string } & Record<string, unknown>;
/** 1行の変更。渡した列だけが変わる。知らない id は新しい行。 */
export type SheetChange = { id: string } & Record<string, unknown>;

export interface SheetColumn {
  key: string;
  label: string;
  /** 1行も無いときに、薄く見せる例 */
  example?: string;
  /** 列の幅（例: '30%'） */
  width: string;
  /** 見出しの横の「？」に出す説明 */
  help?: string;
  /** 見出しを押して並べ替えられるか（並べ替えの名前は key） */
  sortable?: boolean;
  /** 空にできない列。文字の列では、新しい行をここに書くまで保存しない */
  required?: boolean;
  /** 直せない列（リンクなど）。中のボタンやリンクは押せる */
  readOnly?: boolean;
  /** この列のマスに付ける見た目 */
  className?: string;
  /** マスの見せ方。なければ文字をそのまま出す */
  render?: (row: SheetRow) => React.ReactNode;
  /** コピーするときの文字。直せない列で使う */
  text?: (row: SheetRow) => string;
  /**
   * 一覧から選ぶ列。値は候補の value で持ち、画面とコピーには名前を出す。
   * 名前を貼り付けると、その名前の候補が入る。
   */
  choice?: {
    emptyLabel?: string;
    /** 貼り付けたときだけ通じる別の言い方 → 候補の value（例: { 高: 'HIGH' }） */
    aliases?: Record<string, string>;
  } & (
    | { options: PickOption[]; allowNew?: false }
    /** 一覧にない言葉も、そのまま値にできる */
    | { options: PickOptions; allowNew: true }
  );
  /** 文字をそのまま持つのではない列（人を選ぶ列など） */
  custom?: {
    /** コピーするときと、空かどうかを見るときの文字 */
    text: (row: SheetRow) => string;
    /** 貼り付けた文字を、この列の値にする。'' は空にするとき */
    fromText: (text: string) => Record<string, unknown>;
    render: (row: SheetRow) => React.ReactNode;
    /** 右側のパネル（SidePanel）で選ぶ列。開いたまま同じ列の別のセルを押すと、そのセルに移る */
    panel?: boolean;
    /** 値を選ぶ画面。typed は、セルで打ち始めた文字 */
    editor: (props: {
      row: SheetRow;
      label: string;
      typed: string;
      onSave: (change: Record<string, unknown>) => void;
      onClose: () => void;
    }) => React.ReactNode;
  };
}

/** 横に送っても左に残す列の数。行が何のことか分かる列まで（1列目が必ず書く文なら1列、ほかは2列）。 */
export const frozenCount = (columns: readonly SheetColumn[]) =>
  Math.min(columns[0]?.required && !columns[0].choice ? 1 : 2, columns.length - 1);

/** 選ぶ画面を開いて直す列か。 */
export const picksValue = (column: SheetColumn) => !!(column.custom || column.choice) && !column.readOnly;

const listOf = (column: SheetColumn): PickOption[] =>
  Array.isArray(column.choice?.options) ? column.choice.options : [];

export function textOf(row: SheetRow, column: SheetColumn): string {
  if (column.custom) return column.custom.text(row);
  if (column.text) return column.text(row);
  const value = String(row[column.key] ?? '');
  if (!column.choice || !value) return value;
  const option = listOf(column).find((o) => o.value === value);
  return option?.full ?? option?.label ?? (column.choice.allowNew ? value : '（見つかりません）');
}

/** 書いた・貼り付けた文字を、その列の値にする。値にできないときは、その理由を返す。 */
export function readText(row: SheetRow, column: SheetColumn, text: string): { cells: Record<string, unknown> } | { problem: string } {
  const now = textOf(row, column);
  if (column.readOnly) return { cells: {} };
  if (column.custom) return { cells: column.custom.fromText(text) };
  if (!text && column.required) return now ? { problem: '空にはできません' } : { cells: {} };
  if (!column.choice || !text) return { cells: { [column.key]: text } };
  if (text === now) return { cells: {} };

  const same = (word?: string) => word !== undefined && fold(word) === fold(text);
  const options = listOf(column);
  const meant = column.choice.aliases?.[text];
  if (meant) return { cells: { [column.key]: meant } };
  const hits =
    [options.filter((o) => same(o.full)), options.filter((o) => same(o.label)), options.filter((o) => same(o.value))].find(
      (found) => found.length > 0,
    ) ?? [];
  if (hits.length === 1 && !hits[0].disabled) return { cells: { [column.key]: hits[0].value } };
  if (hits.length > 1) return { problem: `「${text}」が${hits.length}つあり、特定できません。セルを開いて選択してください` };
  if (column.choice.allowNew) return { cells: { [column.key]: text } };
  return {
    problem: column.required
      ? `「${text}」は選択できません（${options.map((o) => o.label).join('・')}から選択します）`
      : `「${text}」は一覧にありません`,
  };
}
