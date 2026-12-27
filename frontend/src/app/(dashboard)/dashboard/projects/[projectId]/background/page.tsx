'use client';

/**
 * 背景・目的ページ（プロジェクト憲章）。
 *
 * - 背景 / 目的 / 成功基準の文章（前からある列）は「まとめ」の欄としてそのまま残し、
 *   その下に小項目と表を置く。小項目・表・人もの金の行は ProjectCharter.details（JSON）。
 * - 人はステークホルダー管理のマスタだけで持つ。ここでは、スポンサー・承認者・判定する人を
 *   その中から選ぶだけにし、登録と編集はしない。
 * - 要求・制約・リスクなどは、それぞれの画面への案内と件数だけを出す。
 * - 保存は入力欄から離れたときに、変えた項目だけを送る（useBackgroundData）。
 */

import { useParams } from 'next/navigation';
import { Landmark, Loader2 } from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { ManualButton } from '@/components/ui/manual-dialog';
import { useReadOnly } from '@/components/read-only-context';
import { EditGate } from '@/components/edit-gate';
import { ProjectBundleIo } from '@/components/io/ProjectBundleIo';
import { Card, CardContent } from '@/components/ui/card';
import { SheetTable, type SheetColumn, type SheetRow } from '@/components/ui/sheet-table';
import { AutosaveText } from '@/components/background/autosave-text';
import { DeciderSection } from '@/components/background/decider-section';
import { JudgeDialog } from '@/components/background/judge-dialog';
import { RelatedFiles } from '@/components/background/related-files';
import { RelatedLinks } from '@/components/background/related-links';
import { ResourceTables } from '@/components/background/resource-tables';
import { useBackgroundData } from '@/components/background/use-background-data';
import {
  BACKGROUND_FIELDS,
  CRITERION_FIELDS,
  GOAL_FIELDS,
  PURPOSE_FIELDS,
  SCOPE_FIELDS,
  SUMMARY_FIELDS,
  charterProgress,
  judgeNames,
  judgeText,
  normalizeDetails,
  parseJudges,
  type CharterCriterion,
  type CharterDetailsPatch,
  type CharterField,
  type Progress,
} from '@/lib/charter-details';
import type { Stakeholder } from '@/lib/stakeholders';

const GOAL_WIDTHS = { goal: '30%', metric: '20%', current: '16%', target: '18%', due: '16%' };
const GOAL_COLUMNS: SheetColumn[] = GOAL_FIELDS.map((f) => ({ ...f, width: GOAL_WIDTHS[f.key] }));

const CRITERION_WIDTHS = { criterion: '36%', method: '26%', judge: '22%', timing: '16%' };

/** 成功基準の列。判定する人は、ステークホルダー管理に登録した人（people）から選ぶ。 */
function criterionColumns(people: Stakeholder[] | null, stakeholderPage: string): SheetColumn[] {
  return CRITERION_FIELDS.map((f) => {
    const column = { ...f, width: CRITERION_WIDTHS[f.key] };
    // 人の一覧が読めないときに選び直すと、選んであった人を消してしまう。文字の欄だけを扱う。
    if (f.key !== 'judge' || !people) return column;
    const judges = ({ judgeIds = [], judge = '' }: SheetRow & Partial<CharterCriterion>) => ({ judgeIds, judge });
    return {
      ...column,
      custom: {
        text: (row) => judgeText(judges(row), people),
        fromText: (text) => ({ ...parseJudges(text, people) }),
        render: (row) => {
          const { judgeIds, judge } = judges(row);
          return (
            <span className="flex flex-wrap gap-1">
              {judgeNames(judgeIds, people).map((name, i) => (
                <span key={i} className="rounded bg-blue-100 px-1.5 text-blue-900">
                  {name}
                </span>
              ))}
              {judge && <span>{judge}</span>}
            </span>
          );
        },
        editor: ({ row, ...props }) => (
          <JudgeDialog {...props} value={judges(row)} people={people} stakeholderPage={stakeholderPage} />
        ),
      },
    };
  });
}

export default function BackgroundPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  // 案件が変わったら、保存待ちの入力ごと作り直す。
  return <BackgroundContent key={projectId} projectId={projectId} />;
}

function BackgroundContent({ projectId }: { projectId: string }) {
  const { canEdit } = useReadOnly();
  const data = useBackgroundData(projectId);
  const { charter, saveCharter } = data;
  const stakeholderPage = `/dashboard/projects/${projectId}/stakeholder-management`;

  const details = normalizeDetails(charter?.details);
  const progress = charterProgress(charter);
  const saveDetails = (key: string, patch: CharterDetailsPatch) => saveCharter(key, { details: patch });

  const summary = (key: keyof typeof SUMMARY_FIELDS) => (
    <Field label={SUMMARY_FIELDS[key].label}>
      <AutosaveText
        label={SUMMARY_FIELDS[key].label}
        value={charter?.[key] ?? ''}
        placeholder={SUMMARY_FIELDS[key].example}
        rows={3}
        onSave={(value) => saveCharter(key, { [key]: value || null })}
      />
    </Field>
  );

  const sections = [
    { id: 'background', label: '背景', progress: progress.background },
    { id: 'purpose', label: '目的', progress: progress.purpose },
    { id: 'success', label: '成功基準', progress: progress.success },
    { id: 'resources', label: '人・もの・金', progress: progress.resources },
    { id: 'deciders', label: 'スポンサー・承認者', progress: progress.deciders },
    { id: 'scope', label: '範囲・予算', progress: progress.scope },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Landmark className="h-5 w-5 text-primary" />
            背景・目的
          </span>
        }
        description="なぜやるのか・何を達成するのか・何をもって成功とするかを書きます。会社の人・もの・金のいまと目標もここにまとめます。"
        help="プロジェクトの土台になる項目を1ページにまとめた画面です。すべて埋める必要はありません。分かるところから書き、分かったら足してください。入力欄から離れると自動で保存されます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <HowToPanel
              steps={[
                '「背景」「目的」「成功基準」は、上の「まとめ」に全体の文章を、下の小さな欄に中身を分けて書きます。入力欄から離れると自動保存されます。',
                '「測れる目標」と「成功基準の表」は、Excel のように使えます。セルを選んで打つと書き換わり、Enter で下、Tab で右へ動きます。Excel からまとめて貼り付けでき、Ctrl（Mac は ⌘）＋ Z で元に戻せます。',
                '「判定する人」は、セルの右の「▼」を押して、ステークホルダー管理に登録した人から選びます。',
                '「人・もの・金」は、会社のいま（ASIS）・めざす状態（TOBE）・その差（GAP）を表に書きます。1つの項目を1行にすると、いまと目標と差が横につながります。箇条書きで書いた行は、右端のボタンで行に分けられます。',
                '人・もの・金の行は、GAP一覧の項目につなげられます。まだ無ければ、行の右端のボタンで足せます。',
                '「スポンサー・承認者」も、登録した人から選びます。人の追加と編集は、ステークホルダー管理の画面でします。',
                '「範囲・予算」に、やること・やらないこと・予算を書きます。1件ずつの管理は、下の「ほかの画面で管理している項目」から開きます。',
                '「関連資料」に企画書・現状資料などのファイルをドラッグ＆ドロップで添付します（全形式・複数可）。',
              ]}
            />
            <ManualButton feature="charter" />
            <ProjectBundleIo
              projectId={projectId}
              canEdit={canEdit}
              onDone={() => {
                if (typeof window !== 'undefined') window.location.reload();
              }}
            />
          </>
        }
      />

      {data.loadError ? (
        <Alert message={data.loadError} action="読み込み直す" onAction={() => window.location.reload()} />
      ) : data.loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <>
          <div className="sticky top-[calc(3.8rem+var(--safe-top))] z-20 -mx-1 space-y-2 bg-background px-1 py-2 lg:top-0">
            <nav aria-label="記入のようす" className="flex gap-2 overflow-x-auto pb-1">
              {sections.map((s) => (
                <ProgressLink key={s.id} {...s} />
              ))}
              <SaveStatus saving={data.saving} />
            </nav>
            {data.error && (
              <Alert
                message={
                  data.unsavedCount > 0
                    ? `${data.error}。書いた内容はこの画面に残っています（${data.unsavedCount}か所）。`
                    : `${data.error}。元の表示に戻しました。`
                }
                action={data.unsavedCount > 0 ? 'もう一度保存' : undefined}
                onAction={data.retry}
              />
            )}
          </div>

          <EditGate dim={false} className="space-y-6">
            <Section id="background" title="背景" help="なぜこのプロジェクトを始めるのかを書きます。">
              {summary('background')}
              <div className="grid gap-4 md:grid-cols-2">
                {BACKGROUND_FIELDS.map((f) => (
                  <DetailField
                    key={f.key}
                    field={f}
                    value={details.background[f.key]}
                    onSave={(value) => saveDetails(`background:${f.key}`, { background: { [f.key]: value } })}
                  />
                ))}
              </div>
            </Section>

            <Section
              id="purpose"
              title="目的"
              help="このプロジェクトで何を達成したいかを書きます。数字で測れるものは「測れる目標」の表に入れます。"
            >
              {summary('purpose')}
              <div className="grid gap-4 md:grid-cols-2">
                {PURPOSE_FIELDS.map((f) => (
                  <DetailField
                    key={f.key}
                    field={f}
                    value={details.purpose[f.key]}
                    onSave={(value) => saveDetails(`purpose:${f.key}`, { purpose: { [f.key]: value } })}
                  />
                ))}
              </div>
              <SheetTable
                title="測れる目標"
                columns={GOAL_COLUMNS}
                rows={details.purpose.goals}
                onChange={(changes) => data.saveRows('goals', changes)}
                onDelete={(ids) => data.deleteRows('goals', ids)}
              />
            </Section>

            <Section
              id="success"
              title="成功基準"
              help="何をもって成功とするかを書きます。だれが・いつ・どう確かめるかまで決めておくと、あとで意見が割れません。"
            >
              {summary('successCriteria')}
              <SheetTable
                title="成功基準の表"
                columns={criterionColumns(data.stakeholderError ? null : data.stakeholders, stakeholderPage)}
                rows={details.success.criteria}
                onChange={(changes) => data.saveRows('criteria', changes)}
                onDelete={(ids) => data.deleteRows('criteria', ids)}
              />
            </Section>

            <Section
              id="resources"
              title="人・もの・金"
              hint="会社として、いまどうで、どうしたいか"
              help="会社の人・もの・金について、いまの状態（ASIS）、めざす状態（TOBE）、その差（GAP）を、1つの項目につき1行で書きます。GAP一覧の項目にもつなげられます。業務の流れの ASIS / TOBE は業務フローの画面で描きます。"
            >
              <ResourceTables projectId={projectId} value={details.resources} onChange={data.saveRows} onDelete={data.deleteRows} />
            </Section>

            <Section
              id="deciders"
              title="スポンサー・承認者"
              hint="ステークホルダー管理に登録した人から選びます"
              help="関わる人の登録・編集は、ステークホルダー管理の画面でします。ここでは、その中からスポンサーと承認者を選びます。"
            >
              <DeciderSection
                stakeholders={data.stakeholders}
                value={charter ?? {}}
                loadError={data.stakeholderError}
                stakeholderPage={stakeholderPage}
                onSelect={(key, id) => saveCharter(key, { [key]: id }, { revertOnError: true })}
              />
            </Section>

            <Section
              id="scope"
              title="範囲・予算"
              help="どこまでをこのプロジェクトでやるか、いくらまで使えるかを文章で書きます。"
            >
              <div className="grid gap-4 md:grid-cols-3">
                {SCOPE_FIELDS.map((f) => (
                  <DetailField
                    key={f.key}
                    field={f}
                    value={charter?.[f.key] ?? ''}
                    rows={3}
                    onSave={(value) => saveCharter(f.key, { [f.key]: value || null })}
                  />
                ))}
              </div>
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-gray-700">ほかの画面で管理している項目</h3>
                <RelatedLinks projectId={projectId} />
              </div>
            </Section>

            <RelatedFiles projectId={projectId} />
          </EditGate>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 小さな部品
// ---------------------------------------------------------------------------

function Alert({ message, action, onAction }: { message: string; action?: string; onAction: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
    >
      <span>{message}</span>
      {action && (
        <button
          type="button"
          onClick={onAction}
          className="rounded-md border border-red-300 bg-white px-3 py-1 text-xs font-medium hover:bg-red-100"
        >
          {action}
        </button>
      )}
    </div>
  );
}

/** 「背景 2/5」のような記入のようす。押すとその場所へ移る。 */
function ProgressLink({
  id,
  label,
  progress,
}: {
  id: string;
  label: string;
  progress: Progress;
}) {
  return (
    <a
      href={`#${id}`}
      className="shrink-0 rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs text-gray-700 hover:border-primary"
    >
      <span className="whitespace-nowrap">
        {label}
        <span className="ml-1.5 font-semibold tabular-nums text-[#050f3e]">
          {`${progress.filled}/${progress.total}`}
        </span>
      </span>
      <span className="mt-1 block h-1 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${(progress.filled / progress.total) * 100}%` }}
        />
      </span>
    </a>
  );
}

function SaveStatus({ saving }: { saving: boolean }) {
  return (
    <span role="status" className="ml-auto flex shrink-0 items-center gap-1 px-1 text-xs text-gray-500">
      {saving && (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          保存中…
        </>
      )}
    </span>
  );
}

function Section({
  id,
  title,
  hint,
  help,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  help: string;
  children: React.ReactNode;
}) {
  return (
    <Card id={id} className="scroll-mt-[calc(8.5rem+var(--safe-top))] border-gray-200 bg-white lg:scroll-mt-20">
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-sm font-semibold text-[#050f3e]">{title}</h2>
          <HelpTooltip text={help} />
          {hint && <span className="text-xs text-gray-500">{hint}</span>}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs font-semibold text-gray-700">
        {label}
        {hint && <span className="ml-1.5 font-normal text-gray-500">{hint}</span>}
      </p>
      {children}
    </div>
  );
}

function DetailField({
  field,
  value,
  rows = 2,
  onSave,
}: {
  field: CharterField<string>;
  value: string;
  rows?: number;
  onSave: (value: string) => void;
}) {
  return (
    <Field label={field.label} hint={field.hint}>
      <AutosaveText label={field.label} value={value} placeholder={field.example} rows={rows} onSave={onSave} />
    </Field>
  );
}
