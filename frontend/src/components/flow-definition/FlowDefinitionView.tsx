'use client';

import { useEffect, useMemo, useState, type ReactNode, type TextareaHTMLAttributes } from 'react';
import Link from 'next/link';
import { AlertCircle, Check, Loader2 } from 'lucide-react';
import { useReadOnly } from '@/components/read-only-context';
import { PickField, PickManyField, type PickOption } from '@/components/ui/pick-field';
import { ResizableTable } from '@/components/ui/resizable-table';
import { useToast } from '@/components/ui/use-toast';
import type { InformationType } from '@/lib/dfd';
import {
  extraSteps,
  extraText,
  flowStepApi,
  type FlowContent,
  type FlowInformation,
  type FlowStep,
  type StepPatch,
} from '@/lib/flow-definition';
import { pageScreenshotApi, screenCandidates } from '@/lib/page-screenshots';
import { informationTypeOptions, roleOptions } from '@/lib/pick-options';
import { cn } from '@/lib/utils';
import { FlowFiles } from './FlowFiles';
import { InformationFilesDialog, InformationName } from './information';
import { useDefinitionDraft } from './use-definition-draft';

const FIELD =
  'block w-full resize-none overflow-hidden rounded border border-transparent bg-transparent px-2 py-1 text-sm text-gray-900 [field-sizing:content] placeholder:text-gray-500 hover:border-gray-300 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-300 disabled:hover:border-transparent';
const BOXED = 'border-gray-300 bg-white';

/** 書いた分だけ高さが伸びる欄 */
const Field = ({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea rows={1} {...props} className={cn(FIELD, className)} />
);

/** 表の1マス。書き終えて欄を離れたら保存する。保存できなければ、もとの値に戻す */
function TextCell({ value, required, onSave, ...props }: {
  value: string;
  /** 空にはできない（空にして離れたら、もとに戻す） */
  required?: boolean;
  onSave: (value: string) => Promise<boolean>;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'required'>) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = async () => {
    const next = draft.trim();
    if (next === value.trim() || (required && !next)) return setDraft(value);
    if (!(await onSave(next))) setDraft(value);
  };
  return <Field {...props} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => void commit()} />;
}

/** 手で書いた補足。はじめは図やマスタと重なる名前を除いて見せ、書き始めたら書いたとおりに残す */
function ExtraField({ initial, onChange, ...props }: {
  initial: string;
  onChange: (value: string) => void;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'>) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Field
      placeholder="図に無いことがあれば書く"
      {...props}
      value={draft ?? initial}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
}

function Fact({ label, children, extra }: { label: string; children?: ReactNode; extra?: ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1 border-b border-gray-100 px-4 py-2 last:border-0 md:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,20rem)]">
      <div className="py-1 text-sm font-medium text-gray-600">{label}</div>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-900', !extra && 'md:col-span-2')}>{children}</div>
      {extra && <div className="min-w-0 max-md:-ml-2">{extra}</div>}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        {note && <p className="text-sm text-gray-600">{note}</p>}
      </div>
      {children}
    </section>
  );
}

const None = () => <span className="text-gray-500">—</span>;
const names = (items: { name: string }[]) => items.map((item) => item.name);

export interface FlowDefinitionViewProps {
  flowId: string;
  projectId: string;
  /** 操作を戻すたびに変わる値。変わったら読み直す */
  version: number;
  informationTypes: InformationType[];
  roles: readonly { id: string; name: string; type?: string | null; color?: string | null }[];
  /** 担当を変えたとき、図のどこへ動かすか */
  lanePositionFor: (nodeId: string, roleId: string | null) => { positionX: number; positionY: number } | null;
  onCreateInformationType: (name: string) => Promise<InformationType | null>;
  /** 工程を直したあと。図を読み直してもらう */
  onFlowChanged: () => void;
}

/**
 * 1本の業務フローの定義。工程・担当・入出力・画面・システムは、フロー図とマスタから出す（写して保存しない）。
 * 工程の表で直すと、フロー図が変わる。手で書くのは、図に無いことだけ。
 */
export function FlowDefinitionView(props: FlowDefinitionViewProps) {
  const { flowId, projectId, version, onFlowChanged } = props;
  const { canEdit } = useReadOnly();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<FlowInformation | null>(null);
  const { def, content, loadError, saving, saveError, savedAt, setField, setSteps, reloadContent, save } = useDefinitionDraft({
    flowId,
    version,
    canEdit,
    onLeaveError: () =>
      toast({ variant: 'destructive', title: '個別定義の最後の編集を保存できませんでした', description: '個別定義を開き直して、内容を確かめてください。' }),
  });

  if (loadError) return <p role="alert" className="py-10 text-center text-sm text-red-700">{loadError}</p>;
  if (!def || !content) return <Loader2 className="mx-auto my-16 h-6 w-6 animate-spin text-blue-600" aria-label="読み込み中" />;

  /** 工程を直す。終わったら、この画面と図の両方を新しくする */
  const change = async (action: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await reloadContent();
      onFlowChanged();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : '工程を保存できませんでした');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const extra = (label: string, key: 'trigger' | 'owner' | 'stakeholders' | 'input' | 'output' | 'system' | 'nextProcess', known: string[]) => (
    <ExtraField
      key={`${key}:${version}`}
      aria-label={`${label}の補足`}
      disabled={!canEdit}
      initial={extraText(def[key], known)}
      onChange={(value) => setField(key, value || null)}
    />
  );
  const own = (label: string, key: 'purpose' | 'frequency' | 'exceptionHandling' | 'tacitNotes' | 'inputDetail', placeholder: string, className?: string) => (
    <Field
      aria-label={label}
      disabled={!canEdit}
      value={def[key] ?? ''}
      placeholder={placeholder}
      onChange={(e) => setField(key, e.target.value || null)}
      className={className}
    />
  );
  const information = (items: FlowInformation[]) =>
    items.length === 0 ? <None /> : items.map((item) => <InformationName key={item.id} item={item} onOpen={setOpened} />);
  const flows = (items: FlowContent['nextFlows']) =>
    items.length === 0 ? <None /> : items.map(({ flowId: id, name }) => (
      <Link key={id} href={`/dashboard/projects/${projectId}/flows/${id}?tab=definition`} className="text-blue-700 hover:underline">{name}</Link>
    ));
  const words = (items: string[]) => (items.length === 0 ? <None /> : items.map((item) => <span key={item}>{item}</span>));

  const { steps } = content;
  const leftSteps = extraSteps(def.doSteps, steps);

  return (
    <div className="space-y-8">
      <Section title="業務の全体">
        <div className="rounded-lg border border-gray-200 bg-white">
          <div className="hidden border-b border-gray-200 bg-gray-50 px-4 py-1.5 text-xs font-medium text-gray-600 md:grid md:grid-cols-[7.5rem_minmax(0,1fr)_minmax(0,20rem)] md:gap-x-4">
            <span />
            <span>フロー図とマスタから</span>
            <span className="px-2">補足</span>
          </div>
          <Fact label="目的">{own('目的', 'purpose', '何のための業務かを書く', '-ml-2')}</Fact>
          <Fact label="きっかけ" extra={extra('きっかけ', 'trigger', [content.trigger ?? ''])}>{content.trigger ?? <None />}</Fact>
          <Fact label="担当" extra={extra('担当', 'owner', names(content.owners))}>{words(names(content.owners))}</Fact>
          <Fact label="関係者" extra={extra('関係者', 'stakeholders', content.people)}>{words(content.people)}</Fact>
          <Fact label="INPUT" extra={extra('INPUT', 'input', names(content.inputs))}>{information(content.inputs)}</Fact>
          <Fact label="OUTPUT" extra={extra('OUTPUT', 'output', names(content.outputs))}>{information(content.outputs)}</Fact>
          <Fact label="システム" extra={extra('システム', 'system', content.systems)}>{words(content.systems)}</Fact>
          <Fact label="前の業務">{flows(content.previousFlows)}</Fact>
          <Fact label="次の業務" extra={extra('次の業務', 'nextProcess', names(content.nextFlows))}>{flows(content.nextFlows)}</Fact>
          <Fact label="頻度">{own('頻度', 'frequency', '例: 毎日、月末に1回', '-ml-2')}</Fact>
        </div>
      </Section>

      <Section title="工程ごとの入出力" note={steps.length > 0 && canEdit ? 'ここで直すと、フロー図も変わります。' : undefined}>
        {steps.length === 0 ? (
          <p className="rounded-lg border border-dashed border-gray-300 px-4 py-6 text-sm text-gray-600">
            フロー図に工程がまだありません。図に工程を足すと、担当・INPUT・OUTPUT・画面がここに並びます。
          </p>
        ) : (
          <StepTable {...props} steps={steps} canEdit={canEdit} change={change} onOpen={setOpened} />
        )}
      </Section>

      <Section title="図に描けないこと">
        <div className="grid gap-4 md:grid-cols-2">
          {([
            ['例外処理', 'exceptionHandling', 'いつもと違うときの対応'],
            ['暗黙知メモ', 'tacitNotes', '口頭のルールや、慣れた人の勘どころ'],
            ['INPUTの詳しい内容', 'inputDetail', '受け取るものの項目・形式・注意'],
          ] as const).map(([label, key, placeholder]) => (
            <label key={key} className="space-y-1 text-sm font-medium text-gray-700">
              {label}
              {own(label, key, placeholder, cn(BOXED, 'min-h-[5rem] font-normal'))}
            </label>
          ))}
          {(leftSteps.length > 0 || steps.length === 0) && (
            <label className="space-y-1 text-sm font-medium text-gray-700">
              {steps.length === 0 ? '手順' : '図に無い手順'}
              <ExtraField
                key={version}
                aria-label={steps.length === 0 ? '手順' : '図に無い手順'}
                disabled={!canEdit}
                initial={leftSteps.join('\n')}
                placeholder="1行に1つずつ書く"
                onChange={(text) => setSteps(text.split('\n'))}
                className={cn(BOXED, 'min-h-[5rem] font-normal')}
              />
            </label>
          )}
        </div>
      </Section>

      <Section title="写真・資料">
        <FlowFiles flowId={flowId} version={version} canEdit={canEdit} />
      </Section>

      {(busy || saving || savedAt || error || saveError) && (
        <div className="pointer-events-none sticky bottom-0 flex justify-end">
          <p
            role={error || saveError ? 'alert' : 'status'}
            className={cn('pointer-events-auto flex items-center gap-1.5 rounded-md border bg-white px-3 py-1.5 text-sm shadow-sm', error || saveError ? 'border-red-300 text-red-700' : 'border-gray-200 text-gray-600')}
          >
            {error || saveError ? <AlertCircle className="h-4 w-4" /> : busy || saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4 text-emerald-600" />}
            <span>{error ?? saveError ?? (busy || saving ? '保存しています' : '保存しました')}</span>
            {!error && saveError && <button type="button" onClick={() => void save()} className="font-medium underline">もう一度保存</button>}
          </p>
        </div>
      )}

      {opened && (
        <InformationFilesDialog projectId={projectId} item={opened} onClose={() => setOpened(null)} onChanged={() => void reloadContent()} />
      )}
    </div>
  );
}

const TH = 'px-3 py-2 font-medium';
const IN_CELL = 'border-transparent bg-transparent disabled:bg-transparent';

function StepTable({
  flowId, projectId, informationTypes, roles, lanePositionFor, onCreateInformationType, steps, canEdit, change, onOpen,
}: FlowDefinitionViewProps & {
  steps: FlowStep[];
  canEdit: boolean;
  change: (action: () => Promise<unknown>) => Promise<boolean>;
  onOpen: (item: FlowInformation) => void;
}) {
  const update = (step: FlowStep, patch: StepPatch) => change(() => flowStepApi.update(flowId, step.nodeId, patch));

  const setInformation = (step: FlowStep, side: 'inputs' | 'outputs', values: string[]) =>
    change(async () => {
      const ids: string[] = [];
      for (const value of values) {
        const known = informationTypes.some((type) => type.id === value) || step[side].some((item) => item.id === value);
        const id = known ? value : (await onCreateInformationType(value))?.id;
        if (!id) throw new Error(`「${value}」をマスタに足せませんでした`);
        ids.push(id);
      }
      const inputs = side === 'inputs' ? ids : step.inputs.map((item) => item.id);
      const outputs = side === 'outputs' ? ids : step.outputs.map((item) => item.id);
      await flowStepApi.setInformation(flowId, step.nodeId, [
        ...inputs.map((informationTypeId) => ({ informationTypeId, direction: 'INPUT' as const })),
        ...outputs.map((informationTypeId) => ({ informationTypeId, direction: 'OUTPUT' as const })),
      ].map((link, order) => ({ ...link, order })));
    });

  const typeOptions = useMemo(() => informationTypeOptions(informationTypes), [informationTypes]);
  const byId = new Map(informationTypes.map((type) => [type.id, type]));
  const informationCell = (step: FlowStep, side: 'inputs' | 'outputs') => (
    <PickManyField
      label={side === 'inputs' ? 'INPUT' : 'OUTPUT'}
      options={typeOptions}
      values={step[side].map((item) => item.id)}
      onChange={(values) => void setInformation(step, side, values)}
      allowNew
      disabled={!canEdit}
      dense
      className={IN_CELL}
      renderChip={(id) => {
        const type = byId.get(id);
        const item = step[side].find((one) => one.id === id) ?? (type && { ...type, fileCount: type.attachmentCount });
        return item && <InformationName item={item} onOpen={onOpen} />;
      }}
    />
  );

  const [screenNames] = useState(() => new Map<string, string>());
  const loadScreens = async (): Promise<PickOption[]> =>
    screenCandidates(await pageScreenshotApi.list(projectId)).map(({ slug, names: found, captions }) => {
      const label = (found.length > 0 ? found : captions).join('・');
      if (label) screenNames.set(slug, label);
      return { value: slug, label: label || slug, sub: slug };
    });

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <ResizableTable tableId="flow-definition-steps" className="w-full min-w-[1080px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-gray-200 bg-gray-50 text-left text-xs text-gray-600">
            <th className={cn(TH, 'w-14')}>No.</th>
            <th className={cn(TH, 'w-[17%]')}>工程</th>
            <th className={cn(TH, 'w-[13%]')}>担当</th>
            <th className={cn(TH, 'w-[17%]')}>INPUT</th>
            <th className={cn(TH, 'w-[17%]')}>OUTPUT</th>
            <th className={cn(TH, 'w-[15%]')}>画面</th>
            <th className={TH}>説明</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((step) => (
            <tr key={step.nodeId} className="border-b border-gray-100 align-top last:border-0">
              <td className="px-3 py-2.5 text-gray-600">
                {step.no}
                {step.type === 'DECISION' && <span className="block whitespace-nowrap text-xs">分岐</span>}
              </td>
              <td className="px-1 py-1.5">
                <TextCell aria-label={`${step.label}の工程名`} value={step.label} required disabled={!canEdit} onSave={(label) => update(step, { label })} className="font-medium" />
              </td>
              <td className="px-1 py-1">
                <PickField
                  label="担当"
                  options={roleOptions(roles)}
                  value={step.role?.id ?? ''}
                  onChange={(roleId) => void update(step, { roleId: roleId || null, ...lanePositionFor(step.nodeId, roleId || null) })}
                  emptyLabel="担当なし"
                  disabled={!canEdit}
                  className={IN_CELL}
                />
              </td>
              <td className="px-1 py-1">{informationCell(step, 'inputs')}</td>
              <td className="px-1 py-1">{informationCell(step, 'outputs')}</td>
              <td className="px-1 py-1">
                <PickManyField
                  label="画面"
                  options={loadScreens}
                  values={step.screens.map((screen) => screen.slug)}
                  allowNew
                  disabled={!canEdit}
                  dense
                  className={IN_CELL}
                  renderChip={(slug) => <span className="min-w-0 break-words" title={slug}>{step.screens.find((s) => s.slug === slug)?.label || slug}</span>}
                  onChange={(slugs) =>
                    void change(() =>
                      flowStepApi.setScreens(flowId, step.nodeId, slugs.map((slug) => ({
                        slug,
                        label: step.screens.find((s) => s.slug === slug)?.label ?? screenNames.get(slug) ?? null,
                      }))),
                    )
                  }
                />
              </td>
              <td className="px-1 py-1.5">
                <TextCell aria-label={`${step.label}の説明`} value={step.description ?? ''} disabled={!canEdit} onSave={(description) => update(step, { description })} placeholder="—" />
              </td>
            </tr>
          ))}
        </tbody>
      </ResizableTable>
    </div>
  );
}
