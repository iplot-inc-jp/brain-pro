'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ExternalLink, Loader2, Plus } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PickField, type PickOption } from '@/components/ui/pick-field';
import type { SubProjectMaster } from '@/lib/masters';
import { namedOptions, stakeholderOptions, treeOptions } from '@/lib/pick-options';
import {
  CAUSE_CATEGORIES,
  LEVELS,
  NEEDS_MTG_OPTIONS,
  RISK_LIFECYCLES,
  RISK_TYPES,
  normalizeRiskType,
  riskLifecycleMeta,
  riskScore,
  scoreBand,
  scoreBandBadgeClasses,
  strategiesForRiskType,
  type Risk,
  type RiskCategory,
  type RiskInput,
  type RiskType,
} from '@/lib/risks';
import { IMPACT_OPTIONS, PROBABILITY_OPTIONS, SIZE_LABELS, STRATEGY_HINTS } from '@/lib/risk-view';
import type { Meeting, Stakeholder } from '@/lib/stakeholders';
import { taskStatusLabels, type Task } from '@/lib/tasks';
import { draftToInput, riskToDraft, type Draft } from './risk-draft';

const FIELD =
  'w-full rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:bg-gray-50';

export interface RiskMasters {
  categories: RiskCategory[];
  subProjects: SubProjectMaster[];
  stakeholders: Stakeholder[];
  meetings: Meeting[];
}

/** リスク1件の編集。よく使う項目を「何が・どのくらい・どうする・だれが」の順に並べる。 */
export function RiskEditDialog({
  projectId,
  risk,
  masters,
  tasks,
  canEdit,
  onSave,
  onCreateTask,
  onClose,
}: {
  projectId: string;
  /** null は新しいリスク */
  risk: Risk | null;
  masters: RiskMasters;
  /** このリスクに紐づくタスク */
  tasks: Task[];
  canEdit: boolean;
  onSave: (input: RiskInput) => Promise<void>;
  /** 内容を保存してから、対応タスクを作る */
  onCreateTask: (input: RiskInput) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => riskToDraft(risk));
  const [busy, setBusy] = useState<'save' | 'task' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((now) => ({ ...now, [key]: value }));
  const setRiskType = (riskType: RiskType) =>
    setDraft((now) => ({
      ...now,
      riskType,
      // 悪い影響と良い影響では、対応のしかたの選択肢が違う
      strategy: strategiesForRiskType(riskType).includes(now.strategy) ? now.strategy : '',
    }));

  const run = async (kind: 'save' | 'task', action: (input: RiskInput) => Promise<void>, fallback: string) => {
    setBusy(kind);
    setError(null);
    try {
      await action(withKnownRefs(draftToInput(draft), masters));
    } catch (e) {
      setError(e instanceof Error ? e.message : fallback);
    }
    setBusy(null);
  };

  const score = riskScore(Number(draft.probabilityScore) || null, Number(draft.impactScore) || null);
  const strategies = strategiesForRiskType(draft.riskType);
  const subProjects = [...masters.subProjects].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const old = oldValues(draft, risk);

  const select = (
    key: keyof Draft,
    label: string,
    options: readonly { value: string; label: string }[],
    empty = '（まだ決めていない）',
  ) => (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <select value={draft[key]} onChange={(e) => set(key, e.target.value)} className={`${FIELD} mt-1 font-normal`}>
        <option value="">{empty}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  /** プロジェクトの資料（人・会議・領域など）から選ぶ欄。検索できる */
  const pick = (key: keyof Draft, label: string, options: PickOption[], empty = '（まだ決めていない）') => (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <PickField
        label={label}
        options={options}
        value={draft[key]}
        onChange={(value) => set(key, value)}
        emptyLabel={empty}
        className="mt-1 font-normal"
      />
    </label>
  );
  const text = (key: keyof Draft, label: string, placeholder: string, rows = 0) => (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      {rows ? (
        <textarea
          value={draft[key]}
          onChange={(e) => set(key, e.target.value)}
          rows={rows}
          placeholder={placeholder}
          className={`${FIELD} mt-1 resize-y font-normal`}
        />
      ) : (
        <input
          value={draft[key]}
          onChange={(e) => set(key, e.target.value)}
          placeholder={placeholder}
          className={`${FIELD} mt-1 font-normal`}
        />
      )}
    </label>
  );
  const same = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

  return (
    <Dialog open onOpenChange={(open) => !open && busy === null && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="text-base">
            {!canEdit ? 'リスクの内容' : risk ? 'リスクを編集' : 'リスクを追加'}
          </DialogTitle>
          <DialogDescription className="sr-only">上から順に、わかるところだけ書けば保存できます。</DialogDescription>
        </DialogHeader>
        <fieldset disabled={!canEdit || busy !== null} className="m-0 min-w-0 space-y-5 border-0 p-0">
          <Step number={1} title="何が起きるか">
            {text('event', '起きるかもしれないこと', '例：回答が遅れるため、移行の準備が間に合わなくなるおそれがある', 2)}
            <div className="grid gap-3 sm:grid-cols-2">
              <Choices
                legend="影響の向き"
                name="riskType"
                value={normalizeRiskType(draft.riskType)}
                options={[
                  { value: 'THREAT', label: '悪い影響', hint: '避けたいこと' },
                  { value: 'OPPORTUNITY', label: '良い影響', hint: '生かしたいこと' },
                ]}
                onChange={(v) => setRiskType(v as RiskType)}
              />
              {pick('categoryId', '種別', namedOptions(masters.categories), '（未分類）')}
            </div>
          </Step>

          <Step number={2} title="どのくらい大きいか">
            <div className="grid gap-3 sm:grid-cols-2">
              {select('probabilityScore', '起きやすさ', PROBABILITY_OPTIONS, '（まだ見積もっていない）')}
              {select('impactScore', '影響の大きさ', IMPACT_OPTIONS, '（まだ見積もっていない）')}
            </div>
            <p className="text-sm text-gray-600">
              大きさ:{' '}
              {score === null ? (
                '両方を選ぶと出ます'
              ) : (
                <span className={`rounded-full border px-2 py-0.5 text-xs font-bold ${scoreBandBadgeClasses[scoreBand(score)]}`}>
                  {`${SIZE_LABELS[scoreBand(score)]}（${draft.probabilityScore} × ${draft.impactScore} = ${score}）`}
                </span>
              )}
            </p>
          </Step>

          <Step number={3} title="どうするか">
            <Choices
              legend="対応のしかた"
              name="strategy"
              value={draft.strategy}
              options={[
                ...strategies.map((s) => ({ value: s, label: s, hint: STRATEGY_HINTS[s] })),
                ...(draft.strategy && !strategies.includes(draft.strategy) ? [{ value: draft.strategy, label: draft.strategy }] : []),
              ]}
              onChange={(v) => set('strategy', v)}
            />
            {text('responsePlan', '対応策（いまからすること）', '例：質問の回答を今週中に催促し、来なければ仮の値で進める', 2)}
            <div className="grid gap-3 sm:grid-cols-2">
              {text('trigger', '起きそうだと気づく兆し', '例：3日たっても返事がない', 2)}
              {text('contingencyPlan', '起きてしまったときにすること', '例：移行の日を1週間延ばす', 2)}
            </div>
          </Step>

          <Step number={4} title="だれが、いつまでに">
            <div className="grid gap-3 sm:grid-cols-3">
              {pick(
                'ownerStakeholderId',
                '担当',
                stakeholderOptions(masters.stakeholders),
                draft.owner.trim() ? `${draft.owner.trim()}（名前だけ）` : undefined,
              )}
              {text('deadline', '期限', '例：2027/1/15')}
              {select('lifecycle', '状態', RISK_LIFECYCLES.map((v) => ({ value: v, label: riskLifecycleMeta[v].label })))}
            </div>
            <div className="rounded-md border border-gray-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-gray-600">対応タスク</p>
                {canEdit && risk && (
                  <button
                    type="button"
                    onClick={() => run('task', onCreateTask, '対応タスクを作れませんでした')}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50"
                  >
                    {busy === 'task' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    保存して対応タスクを作る
                  </button>
                )}
              </div>
              {tasks.length === 0 ? (
                <p className="mt-1 text-xs text-gray-500">
                  {risk ? 'まだありません。作ると、タスク管理に「[リスク対応]」で始まるタスクが入ります。' : '保存すると、対応タスクを作れます。'}
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {tasks.map((task) => (
                    <li key={task.id} className="flex items-center gap-2 text-xs">
                      <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[11px] ${(taskStatusLabels[task.status] ?? taskStatusLabels.OPEN).color}`}>
                        {(taskStatusLabels[task.status] ?? taskStatusLabels.OPEN).label}
                      </span>
                      <Link
                        href={`/dashboard/projects/${projectId}/tasks/${task.id}`}
                        className="inline-flex min-w-0 items-center gap-1 text-blue-600 hover:underline"
                      >
                        <span className="truncate">{task.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Step>

          <details className="rounded-md border border-gray-200 p-3">
            <summary className="cursor-pointer text-sm font-medium text-gray-700">
              そのほかの項目（備考・領域・見直す会議など）
            </summary>
            <div className="mt-3 space-y-3">
              {text('note', '備考（根拠・経緯など）', '', 4)}
              <div className="grid gap-3 sm:grid-cols-2">
                {pick('subProjectId', '領域', treeOptions(subProjects))}
                {pick('reviewMeetingId', '見直す会議', namedOptions(masters.meetings))}
                {select('type', '区分', same(RISK_TYPES))}
                {select('causeCategory', '原因の区分', same(CAUSE_CATEGORIES))}
                {select('priority', '優先度', same(LEVELS))}
                {select('needsMtg', '打ち合わせが必要か', same(NEEDS_MTG_OPTIONS))}
                {text('mtgDate', '打ち合わせの日', '例：2027/1/10')}
              </div>
              {old.length > 0 && (
                <dl className="space-y-1 rounded-md border border-dashed border-gray-300 bg-gray-50 p-2.5 text-xs text-gray-600">
                  <p className="font-medium text-gray-500">前の画面で書いた内容（上の欄に書くと、そちらを使います）</p>
                  {old.map(([label, value]) => (
                    <div key={label} className="flex gap-2">
                      <dt className="shrink-0 text-gray-500">{label}</dt>
                      <dd className="whitespace-pre-wrap break-words">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </details>
        </fieldset>

        {error && (
          <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="sticky -bottom-6 -mx-6 -mb-6 flex justify-end gap-2 border-t border-gray-200 bg-white px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy !== null}
            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            {canEdit ? 'やめる' : '閉じる'}
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => run('save', onSave, '保存に失敗しました')}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}
              保存
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold text-[#050f3e]">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#050f3e] text-xs text-white">{number}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function Choices({
  legend,
  name,
  value,
  options,
  onChange,
}: {
  legend: string;
  name: string;
  value: string;
  options: { value: string; label: string; hint?: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="text-xs font-medium text-gray-600">{legend}</legend>
      <div className="mt-1 grid gap-1.5 sm:grid-cols-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={`flex cursor-pointer items-start gap-2 rounded-md border px-2.5 py-1.5 text-sm ${
              value === o.value ? 'border-primary bg-blue-50' : 'border-gray-200 hover:bg-gray-50'
            }`}
          >
            <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} className="mt-1" />
            <span>
              {o.label}
              {o.hint && <span className="block text-xs text-gray-500">{o.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** 開いている間に消された種別・領域・担当・会議は、未設定にして送る（古い id のままだと保存できない）。 */
function withKnownRefs(input: RiskInput, m: RiskMasters): RiskInput {
  const known = (id: string | null | undefined, list: readonly { id: string }[]) =>
    id && list.some((item) => item.id === id) ? id : null;
  return {
    ...input,
    categoryId: known(input.categoryId, m.categories),
    subProjectId: known(input.subProjectId, m.subProjects),
    ownerStakeholderId: known(input.ownerStakeholderId, m.stakeholders),
    reviewMeetingId: known(input.reviewMeetingId, m.meetings),
  };
}

/** 前の画面だけにあった欄の値。いまの欄が空のときだけ見せる。 */
function oldValues(d: Draft, risk: Risk | null): [string, string][] {
  const rows: [string, string, boolean][] = [
    ['発生確率', d.probability, !!d.probabilityScore],
    ['影響度', d.impact, !!d.impactScore],
    ['ステータス', d.status, !!risk?.lifecycle?.trim()],
  ];
  return rows.filter(([, value, replaced]) => value.trim() && !replaced).map(([label, value]) => [label, value]);
}
