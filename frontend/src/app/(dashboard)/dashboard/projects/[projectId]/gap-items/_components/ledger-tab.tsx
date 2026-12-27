'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { SheetTable, type SheetChange, type SheetColumn, type SheetRow } from '@/components/ui/sheet-table';
import { useWholeSave } from '@/hooks/use-whole-save';
import { cn } from '@/lib/utils';
import { Loader2, ClipboardList } from 'lucide-react';
import { useTableSort } from '@/lib/use-table-sort';
import { diffLedgerRows, gapLedgerApi } from '@/lib/gap-ledger';
import {
  roadmapPhaseApi,
  phaseStorageKey,
  resolvePhase,
  type RoadmapPhase,
} from '@/lib/roadmap-phases';

type Priority = 'HIGH' | 'MEDIUM' | 'LOW';
type GapStatus = 'OPEN' | 'RESOLVED';

export type LedgerGapItem = {
  id: string;
  businessArea: string;
  asisDescription: string | null;
  tobeDescription: string | null;
  gapDescription: string | null;
  priority: Priority;
  status: GapStatus;
  ownerName: string | null;
};

const priorityLabel: Record<Priority, string> = {
  HIGH: '高',
  MEDIUM: '中',
  LOW: '低',
};
const priorityBadge: Record<Priority, string> = {
  HIGH: 'text-red-700 bg-red-50 border-red-300',
  MEDIUM: 'text-amber-700 bg-amber-50 border-amber-300',
  LOW: 'text-gray-600 bg-gray-100 border-gray-300',
};

// 優先度スコア用の難易度係数（課題9: 低=1 / 中=3 / 高=5）
const SCORE_DIFF: Record<string, number> = { LOW: 1, MID: 3, HIGH: 5 };
/** 日本語で書いた難易度。取り込みで、このまま入っているデータもある */
const DIFFICULTY_WORDS: Record<string, string> = { 低: 'LOW', 中: 'MID', 高: 'HIGH' };
const SCORE_DIFF_LABEL: Record<string, string> = {
  LOW: '低 (=1)',
  MID: '中 (=3)',
  HIGH: '高 (=5)',
};

// TOBE フェーズ（RoadmapPhase マスタ駆動。ロードマップページと共有）。
// 保存値は legacyKey ?? name（未割当は 'NONE'）。バッジは旧固定キーのみ
// 専用色、カスタムフェーズは共通色にフォールバック。
const phaseBadge: Record<string, string> = {
  Q: 'text-emerald-700 bg-emerald-50 border-emerald-300',
  P2: 'text-amber-700 bg-amber-50 border-amber-300',
  P3: 'text-gray-600 bg-gray-100 border-gray-300',
  NONE: 'text-gray-400 bg-white border-gray-200 border-dashed',
};
const customPhaseBadge = 'text-blue-700 bg-blue-50 border-blue-300';

const filled = (v: string | null | undefined) => !!v && v.trim() !== '';

// gap id ごとの追加メタ（インパクト/難易度/フェーズ/補完問い）を GapLedger テーブルに保存
type ScoreRow = {
  gapId: string;
  impact: string; // 件/月（削減は負数）
  difficulty: string; // LOW/MID/HIGH
  phase: string; // GapLedger.phase の生値（フェーズの legacyKey ?? name。未割当は NONE）
  toComplete: string; // 補完すべきこと
};

// 台帳行がまだ無い GAP の表示初期値（保存時はここからの差分だけを送る）
const DEFAULT_SCORE: Omit<ScoreRow, 'gapId'> = {
  impact: '',
  difficulty: 'MID',
  phase: 'NONE',
  toComplete: '',
};

// 台帳テーブルの1行（GAP item + メタ + 完備チェックの導出値）
type LedgerRow = {
  item: LedgerGapItem;
  meta: ScoreRow;
  seq: number;
  asisOk: boolean;
  tobeOk: boolean;
  gapOk: boolean;
  allThree: boolean;
  score: number | null;
  coef: number;
};

// ヘッダーソート用: 優先度は 低 < 中 < 高 の順位で比較
const PRIORITY_RANK: Record<Priority, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 };

// 台帳テーブル（課題一覧/対応表）のヘッダークリックソート accessor。
// 表示用の派生値で比較する。ID（連番）と補完すべきこと（入力欄）は対象外。
// ※ 優先度スコア表はスコア降順に自動整列済みの計算結果表のためソートUI対象外。
const ledgerSortAccessors: Record<
  string,
  (r: LedgerRow) => string | number | null
> = {
  businessArea: (r) => r.item.businessArea,
  asis: (r) => (filled(r.item.asisDescription) ? r.item.asisDescription : null),
  tobe: (r) => (filled(r.item.tobeDescription) ? r.item.tobeDescription : null),
  gap: (r) => (filled(r.item.gapDescription) ? r.item.gapDescription : null),
  priority: (r) => PRIORITY_RANK[r.item.priority],
  // 対応表: 埋まっている要素数（0〜3。3=揃）。昇順なら要補完の行が先頭に来る
  check: (r) => (r.asisOk ? 1 : 0) + (r.tobeOk ? 1 : 0) + (r.gapOk ? 1 : 0),
};

/** 台帳の追加の値を読み、変えたらすぐ保存する。送るのは、変えた GAP の変えた項目だけ。 */
function useGapLedgerMeta(projectId: string) {
  const [rows, setRows] = useState<ScoreRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // サーバーに保存済みの値（gapId → 行）。保存時はここからの差分だけを送り、
  // 他の人・ロードマップ画面が変えた GAP やキーを上書きしない。
  const savedRef = useRef<Record<string, ScoreRow>>({});

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadError(null);
      try {
        const fetched = await gapLedgerApi.list(projectId);
        if (!active) return;
        const next = fetched.map((r) => ({
          gapId: r.gapId,
          impact: r.impact ?? DEFAULT_SCORE.impact,
          difficulty: DIFFICULTY_WORDS[r.difficulty ?? ''] ?? (r.difficulty || DEFAULT_SCORE.difficulty),
          phase: r.phase ?? DEFAULT_SCORE.phase,
          toComplete: r.toComplete ?? DEFAULT_SCORE.toComplete,
        }));
        savedRef.current = Object.fromEntries(next.map((r) => [r.gapId, r]));
        setRows(next);
        setLoaded(true);
      } catch (err) {
        console.error('Failed to load gap ledger:', err);
        if (active) setLoadError('GAP台帳の読み込みに失敗しました。再読み込みしてください');
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  const { status, changed, retry } = useWholeSave(async () => {
    const changes = diffLedgerRows(savedRef.current, rows, DEFAULT_SCORE);
    if (changes.length > 0) await gapLedgerApi.save(projectId, changes);
    savedRef.current = { ...savedRef.current, ...Object.fromEntries(rows.map((r) => [r.gapId, r])) };
  }, 0);

  const change = useCallback(
    (changes: SheetChange[]) => {
      setRows((prev) => {
        const next = new Map(prev.map((row) => [row.gapId, row]));
        for (const { id, ...cells } of changes) next.set(id, { ...DEFAULT_SCORE, ...next.get(id), ...cells, gapId: id });
        return Array.from(next.values());
      });
      changed();
    },
    [changed],
  );

  return { rows, loaded, change, status, retry, loadError };
}

const chip = 'inline-block whitespace-nowrap rounded border px-2 py-0.5 text-xs font-semibold';
const missing = <span className="inline-block rounded border border-dashed border-gray-300 px-1.5 py-0.5 text-xs text-gray-400">？</span>;

const priorityColumn = (key: string, label: string): SheetColumn => ({
  key,
  label,
  width: '5.5rem',
  readOnly: true,
  sortable: true,
  text: (row) => priorityLabel[row.priority as Priority],
  render: (row) => <span className={cn(chip, priorityBadge[row.priority as Priority])}>{priorityLabel[row.priority as Priority]}</span>,
});
/** GAP一覧で書く文章。ここでは見るだけ */
const bodyColumn = (key: string, label: string, className?: string): SheetColumn => ({
  key,
  label,
  className,
  width: '12rem',
  readOnly: true,
  sortable: true,
  render: (row) => (filled(row[key] as string) ? String(row[key]) : missing),
});

const checks = (row: SheetRow) => [
  { name: 'A', ok: !!row.asisOk },
  { name: 'T', ok: !!row.tobeOk },
  { name: 'G', ok: !!row.gapOk },
  { name: '揃', ok: !!row.allThree },
];

const LEDGER_COLUMNS: SheetColumn[] = [
  { key: 'seq', label: 'ID', width: '3rem', readOnly: true, className: 'text-gray-500' },
  { key: 'businessArea', label: '業務・領域', width: '9rem', readOnly: true, sortable: true, className: 'font-medium' },
  bodyColumn('asis', 'ASIS'),
  bodyColumn('tobe', 'TOBE'),
  bodyColumn('gap', 'GAP', 'bg-amber-50/40'),
  priorityColumn('priority', '優先度'),
  {
    key: 'check',
    label: '対応表（A/T/G・揃）',
    width: '11rem',
    readOnly: true,
    sortable: true,
    help: 'ASIS/TOBE/GAPの各セルが埋まっているか（✓/✗）と、3つ揃ったか。1つでも✗なら補完すべきことを記入。',
    text: (row) => checks(row).map(({ name, ok }) => `${name}${ok ? '✓' : '✗'}`).join(' '),
    render: (row) => (
      <span className="flex items-center gap-2 text-xs">
        {checks(row).map(({ name, ok }) => (
          <span key={name} className="inline-flex items-center gap-0.5 text-gray-500">
            {name}
            <span className={cn('inline-flex h-5 w-5 items-center justify-center rounded-full font-bold', ok ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-600')}>
              {ok ? '✓' : '✗'}
            </span>
          </span>
        ))}
      </span>
    ),
  },
  { key: 'toComplete', label: '補完すべきこと', width: '15rem', help: '✗がある行に、次回のヒアリングで聞くことを書きます。' },
];

export function LedgerTab({
  projectId,
  items,
  loading,
}: {
  projectId: string;
  items: LedgerGapItem[];
  loading: boolean;
}) {
  const { rows: meta, loaded, change, status, retry, loadError } = useGapLedgerMeta(projectId);
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);

  // フェーズマスタ（RoadmapPhase）。list がバックエンドで初期3フェーズ（Q/P2/P3）をシード。
  const [phases, setPhases] = useState<RoadmapPhase[]>([]);
  useEffect(() => {
    let active = true;
    roadmapPhaseApi
      .list(projectId)
      .then((rows) => {
        if (active) setPhases([...rows].sort((a, b) => a.order - b.order));
      })
      .catch((err) => console.error('Failed to load roadmap phases:', err));
    return () => {
      active = false;
    };
  }, [projectId]);

  // GapLedger.phase の生値 → 選択肢の値（legacyKey 一致 → name 一致 → 未割当）
  const phaseValueOf = useCallback(
    (raw: string) => {
      const p = resolvePhase(raw, phases);
      return p ? phaseStorageKey(p) : '';
    },
    [phases],
  );

  const metaFor = (gapId: string): ScoreRow =>
    meta.find((m) => m.gapId === gapId) ?? { gapId, ...DEFAULT_SCORE };

  // 各 GAP item の完備状態とスコアを導出
  const rows = useMemo<LedgerRow[]>(() => {
    return items.map((it, i) => {
      const m = metaFor(it.id);
      const asisOk = filled(it.asisDescription);
      const tobeOk = filled(it.tobeDescription);
      const gapOk = filled(it.gapDescription);
      const allThree = asisOk && tobeOk && gapOk;
      const impact = Number(String(m.impact ?? '').replace(/[, ]/g, ''));
      const hasImpact = Number.isFinite(impact) && m.impact.trim() !== '';
      const coef = SCORE_DIFF[m.difficulty] ?? 3;
      const score = hasImpact ? Math.abs(impact) / coef : null;
      return {
        item: it,
        meta: m,
        seq: i + 1,
        asisOk,
        tobeOk,
        gapOk,
        allThree,
        score,
        coef,
      };
    });
    // meta を依存に含めるため items + meta が変わると再計算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, meta]);

  const completeness = useMemo(() => {
    const total = rows.length;
    const complete = rows.filter((r) => r.allThree).length;
    return { total, complete, incomplete: total - complete };
  }, [rows]);

  // スコアの高い順。まだ出ていない行は、そのあとに元の順で並べる。
  const byScore = useMemo(() => [...rows].sort((a, b) => (b.score ?? -1) - (a.score ?? -1)), [rows]);
  const scored = byScore.filter((r) => r.score !== null).length;
  /** 書いている途中で行が動かないよう、並べ直すのは押したときだけ */
  const [reorders, setReorders] = useState(0);

  // 台帳テーブルのヘッダークリックソート（解除時は元の連番順に戻る）。
  // 優先度スコア表は scoreSorted（スコア降順固定）のままで対象外。
  const { sorted, sortKey, sortDir, toggleSort } = useTableSort(
    rows,
    ledgerSortAccessors,
  );

  const visible = onlyIncomplete ? sorted.filter((r) => !r.allThree) : sorted;

  const ledgerRows = visible.map(({ item, meta: m, seq, asisOk, tobeOk, gapOk, allThree }) => ({
    id: item.id,
    seq,
    businessArea: item.businessArea,
    asis: item.asisDescription,
    tobe: item.tobeDescription,
    gap: item.gapDescription,
    priority: item.priority,
    asisOk,
    tobeOk,
    gapOk,
    allThree,
    toComplete: m.toComplete,
  }));

  const scoreRows = byScore.map(({ item, meta: m, score }, i) => {
    // 主観=高 なのにスコア下位、または主観=低 なのにスコア上位
    const isTop = i < Math.ceil(scored / 3);
    return {
      id: item.id,
      rank: score === null ? '' : String(i + 1),
      businessArea: item.businessArea,
      priority: item.priority,
      impact: m.impact,
      difficulty: m.difficulty,
      score: score === null ? '' : score.toFixed(1),
      mismatch: score !== null && ((item.priority === 'HIGH' && !isTop) || (item.priority === 'LOW' && isTop)),
      phase: phaseValueOf(m.phase),
    };
  });
  const scoreColumns: SheetColumn[] = [
    { key: 'rank', label: '順', width: '3rem', readOnly: true, className: 'text-gray-500', render: (row) => String(row.rank || '—') },
    { key: 'businessArea', label: '業務・領域', width: '14rem', readOnly: true, className: 'font-medium' },
    priorityColumn('priority', '主観優先度'),
    { key: 'impact', label: 'インパクト(件/月)', width: '8rem', className: 'text-right', help: '1か月に何件へ効くか。減る数は -10 のように書きます。' },
    {
      key: 'difficulty',
      label: '難易度',
      width: '7rem',
      required: true,
      choice: {
        options: Object.entries(SCORE_DIFF_LABEL).map(([value, label]) => ({ value, label })),
        aliases: DIFFICULTY_WORDS,
      },
    },
    {
      key: 'score',
      label: 'スコア',
      width: '6rem',
      readOnly: true,
      className: 'text-right',
      render: (row) =>
        row.score ? (
          <span className="inline-flex items-center gap-1 font-bold text-blue-700">
            {String(row.score)}
            {!!row.mismatch && <span title="主観優先度と客観スコアが乖離しています" className="text-amber-500">⚠</span>}
          </span>
        ) : (
          '—'
        ),
    },
    {
      key: 'phase',
      label: 'TOBE 3段階',
      width: '10rem',
      choice: { options: phases.map((p) => ({ value: phaseStorageKey(p), label: p.name })), emptyLabel: '未割当' },
      render: (row) => (
        <span className={cn(chip, 'whitespace-normal font-normal', phaseBadge[String(row.phase || 'NONE')] ?? customPhaseBadge)}>
          {phases.find((p) => phaseStorageKey(p) === row.phase)?.name ?? '未割当'}
        </span>
      ),
    },
  ];
  const changeScore = (changes: SheetChange[]) =>
    change(changes.map((c) => (c.phase === '' ? { ...c, phase: 'NONE' } : c)));

  if (loading) {
    return (
      <div className="flex items-center justify-center h-[260px]">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* サマリー + ツールバー */}
      <Card className="bg-white border-gray-200">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2 text-gray-700 font-medium">
              <ClipboardList className="h-5 w-5 text-blue-600" />
              課題一覧 / 対応表
              <HelpTooltip text="既存GAP itemsを1業務1行の台帳として表示。対応表=ASIS/TOBE/GAPが全て埋まっているか（✓/✗）の自己チェックと補完すべきこと。優先度スコア=|インパクト|÷難易度。" />
            </div>
            <div className="flex items-center gap-2 text-sm">
              <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                3要素揃い {completeness.complete}
              </span>
              <span className="text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                要補完 {completeness.incomplete}
              </span>
            </div>
            <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyIncomplete}
                onChange={(e) => setOnlyIncomplete(e.target.checked)}
                className="rounded border-gray-300"
              />
              未完備のみ
            </label>
            <p role="status" className="ml-auto text-xs text-gray-500">
              {status === 'saving' ? '保存しています…' : status === 'saved' ? '保存しました' : ''}
            </p>
          </div>
          <p className="text-xs text-gray-400 mt-2">
            ASIS/TOBE/GAP本文・優先度はGAP一覧タブで編集。ここで書くインパクト/難易度/フェーズ/補完すべきことは、すぐ保存されます。
          </p>
        </CardContent>
      </Card>

      {(loadError || status === 'error') && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {loadError ?? '保存できませんでした。入力は残しています。'}
          {!loadError && (
            <button type="button" onClick={() => void retry()} className="rounded-md border border-red-300 bg-white px-2.5 py-1 font-medium hover:bg-red-100">
              もう一度保存する
            </button>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <Card className="bg-white border-gray-200">
          <CardContent className="py-12 text-center text-gray-500 text-sm">
            GAP（課題）がまだありません。「GAP一覧」タブで追加してください。
          </CardContent>
        </Card>
      ) : (
        <>
          {/* 台帳 + 対応表 */}
          <Card className="bg-white border-gray-200 overflow-hidden">
            <CardContent className="p-0">
              <div className="p-3">
                <SheetTable
                  title="課題一覧 / 対応表"
                  hideTitle
                  tableId="gap-ledger"
                  minWidth="80rem"
                  fixedRows
                  columns={LEDGER_COLUMNS}
                  rows={ledgerRows}
                  onChange={change}
                  sort={{ current: sortKey, dir: sortDir, onToggle: toggleSort }}
                  orderKey={`${sortKey}:${sortDir}:${onlyIncomplete}`}
                  rowClass={(row) => (row.allThree ? undefined : 'bg-red-50/30')}
                  emptyText={onlyIncomplete ? '足りない行はありません。' : undefined}
                />
              </div>
            </CardContent>
          </Card>

          {/* 優先度スコア + TOBE3段階 */}
          <Card className="bg-white border-gray-200 overflow-hidden">
            <CardContent className="p-4 space-y-3">
              <div>
                <h3 className="font-semibold text-gray-900 flex items-center gap-2">
                  優先度スコア（|インパクト| ÷ 難易度）＆ TOBE 3段階
                  <HelpTooltip text="優先度スコア = |インパクト(件/月)| ÷ 難易度（低=1/中=3/高=5）。スコア降順で着手順。主観の優先度(高/中/低)との乖離を客観スコアで確認。TOBE3段階=3ヶ月/1年/3年のフェーズ割当。" />
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  各課題にインパクト（件/月、削減は負数）と難易度を書くと、スコアと順位が出ます。フェーズ（3ヶ月/1年/3年）も割り当てられます。
                </p>
              </div>

              <SheetTable
                title="優先度スコア"
                hideTitle
                tableId="gap-ledger-2"
                fixedRows
                columns={scoreColumns}
                rows={scoreRows}
                onChange={changeScore}
                orderKey={`${loaded}:${reorders}`}
                note={
                  <button
                    type="button"
                    onClick={() => setReorders((n) => n + 1)}
                    className="ml-auto rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
                  >
                    スコアの高い順に並べ直す
                  </button>
                }
              />
              <p className="text-xs text-gray-400">
                ⚠ = 主観優先度（高/中/低）と客観スコアが乖離しているサイン。難易度係数: 低=1 / 中=3 / 高=5。
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
