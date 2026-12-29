'use client';

/**
 * 背景・目的ページ（プロジェクト憲章）。
 *
 * - まとめと小項目は、1件1行のリスト（charter-lists.ts）。表・人もの金の行と同じく ProjectCharter.details（JSON）に持つ。
 *   前からの文章（背景 / 目的 / 成功基準の列など）は、人が「リストに変換」を押すまでそのまま残す。
 * - 人はステークホルダー管理のマスタだけで持つ。ここでは、スポンサー・承認者・判定する人を
 *   その中から選ぶだけにし、登録と編集はしない。
 * - スコープは details の表。予算は、ロードマップのフェーズ（RoadmapPhase）に持つ。
 * - 要求・制約・リスクなどは、それぞれの画面への案内と件数だけを出す。
 * - 保存は入力欄から離れたときに、変えた項目だけを送る（useBackgroundData）。
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Landmark, ListTree, Loader2, Sparkles } from 'lucide-react';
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
import { CharterSuggestDialog } from '@/components/background/charter-suggest-dialog';
import { DeciderSection } from '@/components/background/decider-section';
import { useCharterDeleted } from '@/components/background/charter-deleted';
import { JudgePanel } from '@/components/background/judge-panel';
import { useLinkItems } from '@/components/background/link-column';
import { ListTable } from '@/components/background/list-table';
import { RelatedFiles } from '@/components/background/related-files';
import { RelatedLinks } from '@/components/background/related-links';
import { ResourceTables } from '@/components/background/resource-tables';
import { BACKGROUND_SECTIONS } from '@/components/background/sections';
import { ScopeTable } from '@/components/background/scope-table';
import { SMALL_BUTTON, SubHead } from '@/components/background/sub-head';
import { useBackgroundData } from '@/components/background/use-background-data';
import { DeletedList, DeletedRows, DeletedToggle } from '@/components/known/deleted-filter';
import { PhasePlanTable, useRoadmapPhases } from '@/components/roadmap/phase-plan-table';
import { periodColumn, type PeriodPreset } from '@/components/ui/period-panel';
import {
  BUDGET_NOTE,
  CRITERION_FIELDS,
  GOAL_FIELDS,
  charterProgress,
  formerPatch,
  formerTexts,
  judgeNames,
  judgeText,
  moveToLists,
  normalizeDetails,
  parseJudges,
  scopeRowsFromText,
  type CharterCriterion,
  type CharterTable,
  type Progress,
} from '@/lib/charter-details';
import { CHARTER_LISTS, type CharterList, type CharterListSpec } from '@/lib/charter-lists';
import type { CharterSuggestTarget } from '@/lib/charter-suggest';
import type { Stakeholder } from '@/lib/stakeholders';

const GOAL_WIDTHS = { goal: '30%', metric: '20%', current: '16%', target: '18%', due: '16%' };
/** phases: 時期として選べる、ロードマップのフェーズ */
const goalColumns = (phases: readonly PeriodPreset[]): SheetColumn[] =>
  GOAL_FIELDS.map((f) => (f.key === 'due' ? periodColumn({ ...f, width: GOAL_WIDTHS[f.key] }, phases) : { ...f, width: GOAL_WIDTHS[f.key] }));

const CRITERION_WIDTHS = { criterion: '36%', method: '26%', judge: '22%', timing: '16%' };

/** 成功基準の列。判定する人は、ステークホルダー管理に登録した人（people）から選ぶ。 */
function criterionColumns(people: Stakeholder[] | null, stakeholderPage: string, phases: readonly PeriodPreset[]): SheetColumn[] {
  return CRITERION_FIELDS.map((f) => {
    const column = { ...f, width: CRITERION_WIDTHS[f.key] };
    if (f.key === 'timing') return periodColumn(column, phases);
    // 人の一覧が読めないときに選び直すと、選んであった人を消してしまう。文字の欄だけを扱う。
    if (f.key !== 'judge' || !people) return column;
    const judges = ({ judgeIds = [], judge = '' }: SheetRow & Partial<CharterCriterion>) => ({ judgeIds, judge });
    return {
      ...column,
      custom: {
        panel: true,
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
          <JudgePanel {...props} value={judges(row)} people={people} stakeholderPage={stakeholderPage} />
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

  const links = useLinkItems(projectId);
  const roadmap = useRoadmapPhases(projectId);
  const phases = roadmap.phases ?? [];

  const details = normalizeDetails(charter?.details);
  const progress = charterProgress(charter, phases);
  const deleted = useCharterDeleted(projectId, details.deleted, (table, id) => data.saveRows(table, [{ id, deleted: false }]));
  // どの表にも無いときは、表ごとに「ありません」と並べず、上に1つだけ出す
  const deletedRows = (table: CharterTable) => (columns: number) => {
    const rows = deleted.of(table);
    return rows.items?.length ? <DeletedRows deleted={rows} colSpan={columns} /> : null;
  };
  const [suggesting, setSuggesting] = useState<CharterSuggestTarget | null>(null);
  const suggestButton = (target: CharterSuggestTarget) =>
    canEdit && (
      <button type="button" onClick={() => setSuggesting(target)} title={target === 'resources' ? '不足している点をAIが提案します' : 'AIの提案と記入例から選択します'} className={SMALL_BUTTON}>
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        候補
      </button>
    );

  const texts = formerTexts(charter);
  const written = CHARTER_LISTS.flatMap(({ key }) => (texts[key] ? [key] : []));
  const convert = (lists: CharterList[]) => saveCharter(`convert:${lists.join()}`, moveToLists(charter, lists, () => crypto.randomUUID()));

  const listsOf = (section: CharterListSpec['section']) =>
    CHARTER_LISTS.filter((list) => list.section === section).map((list) => (
      <ListTable
        key={list.key}
        list={list}
        rows={details.lists[list.key]}
        text={texts[list.key]}
        phases={phases}
        action={list.key === 'outcome' && suggestButton('outcome')}
        footer={deletedRows(list.key)}
        onChange={(changes) => data.saveRows(list.key, changes)}
        onDelete={(ids) => data.deleteRows(list.key, ids)}
        onText={(value) => saveCharter(`text:${list.key}`, formerPatch(list.key, value || null))}
        onConvert={() => convert([list.key])}
      />
    ));

  // 左のメニューから場所を選んで開いたとき。上の表まで出そろってから動かす（途中だと、場所がずれる）
  const ready = !data.loading && !data.loadError && !!(links.settled && (roadmap.phases || roadmap.error));
  useEffect(() => {
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView?.();
  }, [ready]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Landmark className="h-5 w-5 text-primary" />
            背景・目的
          </span>
        }
        description="実施する理由・達成目標・成功の判断基準を記入します。"
        help="プロジェクトの土台になる項目を1ページにまとめた画面です。すべて入力する必要はなく、分かる項目から記入してください。入力欄から離れると自動保存されます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        toolbar={
          !data.loading &&
          !data.loadError && (
            <nav aria-label="記入状況" className="flex flex-wrap items-center gap-1">
              {BACKGROUND_SECTIONS.map(({ id, label }) => id in progress && (
                <ProgressLink key={id} id={id} label={label} progress={progress[id as keyof typeof progress]} />
              ))}
              <DeletedToggle deleted={deleted} />
              <SaveStatus saving={data.saving} />
            </nav>
          )
        }
        actions={
          <>
            <HowToPanel
              steps={[
                '「背景」「目的」「成功基準」は、1件につき1行のリストで記入します。以前に文章で記入した項目は、「リストに変換」を押すと、見出し・箇条書き・文ごとに行へ分かれます。',
                '表は、Excel と同様に操作できます。セルを選択して入力すると上書きされ、Enter で下、Tab で右へ移動します。セルの中の改行は、入力中に Alt（Mac は ⌘）＋ Enter です。Excel から一括で貼り付けでき、Ctrl（Mac は ⌘）＋ Z で元に戻せます。',
                '長い文字列は、画面上部の「折り返し」を選択すると、複数行で全文が表示されます。',
                '「実現すること」「数値目標」「成功基準の表」は、「候補」を押すと、AIの提案と記入例から選択できます。選択したものだけが表に追加されます。',
                '「時期」と「判定者」は、セルの右の「▼」を押すと、右側のパネルで選択できます。時期は月・日のどちらでも、いつからいつまでかを指定できます。判定者は、ステークホルダー管理に登録した人から選択します。',
                '「人・もの・金」は、会社の現状（ASIS）・目指す状態（TOBE）・差分（GAP）を、1項目につき1行で記入します。1行にまとめて書いた内容は、右端のボタンか「まとめて分割」で行に分割できます。',
                '人・もの・金も、「候補」を押すと、記入済みの背景・目的をもとに、AIが不足している差（GAP）を提案します。',
                '人・もの・金の行は、GAP一覧の項目に紐付けできます。該当する項目がない場合は、行の右端のボタンか「GAP一覧に一括追加」で追加できます。',
                '「タスクを一括作成」か行の右端のボタンで、差（GAP）からタスクを作成できます。担当と日程を確認してから登録します。AIで作業ごとに分割し、日程を付けることもできます。',
                '「スポンサー・承認者」も、登録した人から選択します。人の追加と編集は、ステークホルダー管理の画面で行います。',
                '「スコープ」に、実施することと対象外を1行ずつ記入します。要求とGAP一覧の項目に紐付けできます。',
                '「予算」は、ロードマップのフェーズごとに、時期と金額を入力します。フェーズの追加・改名はロードマップの画面で行います。',
                '削除した行は、上部の「削除済みを除く」を外すと表の下に表示され、「復元」で元に戻せます。',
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
        <Alert message={data.loadError} action="再読み込み" onAction={() => window.location.reload()} />
      ) : data.loading ? (
        <div className="flex h-[200px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </div>
      ) : (
        <>
            {data.error && (
              <Alert
                message={
                  data.unsavedCount > 0
                    ? `${data.error}。入力した内容はこの画面に残っています（${data.unsavedCount}か所）。`
                    : `${data.error}。元の表示に戻しました。`
                }
                action={data.unsavedCount > 0 ? '再保存' : undefined}
                onAction={data.retry}
              />
            )}

          {links.error && <Alert message={links.error} />}
          {deleted.shown && deleted.count === 0 && <DeletedList deleted={deleted.of()} />}

          {canEdit && written.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
              文章で記入した項目が{written.length}件あります。
              <button type="button" onClick={() => convert(written)} title="見出し・箇条書き・文ごとに行を分けます。⌘Z（Ctrl+Z）で元に戻せます" className={SMALL_BUTTON}>
                <ListTree className="h-3.5 w-3.5" aria-hidden="true" />
                すべてリストに変換
              </button>
            </div>
          )}

          <EditGate dim={false} className="space-y-6">
            <Section id="background" title="背景" help="このプロジェクトを始める理由を記入します。">
              {listsOf('background')}
            </Section>

            <Section
              id="purpose"
              title="目的"
              help="このプロジェクトで達成したいことを記入します。数値で測れるものは「数値目標」の表に入力します。"
            >
              {listsOf('purpose')}
              <Item id="goals" title="数値目標" action={suggestButton('goals')}>
                <SheetTable
                  title="数値目標"
                  hideTitle
                  columns={goalColumns(phases)}
                  rows={details.purpose.goals}
                  onChange={(changes) => data.saveRows('goals', changes)}
                  onDelete={(ids) => data.deleteRows('goals', ids)}
                  footer={deletedRows('goals')}
                />
              </Item>
            </Section>

            <Section
              id="success"
              title="成功基準"
              help="何をもって成功とするかを記入します。誰が・いつ・どう確認するかまで決めておくと、後で意見が分かれません。"
            >
              {listsOf('success')}
              <Item id="criteria" title="成功基準の表" action={suggestButton('criteria')}>
                <SheetTable
                  title="成功基準の表"
                  hideTitle
                  columns={criterionColumns(data.stakeholderError ? null : data.stakeholders, stakeholderPage, phases)}
                  rows={details.success.criteria}
                  onChange={(changes) => data.saveRows('criteria', changes)}
                  onDelete={(ids) => data.deleteRows('criteria', ids)}
                  footer={deletedRows('criteria')}
                />
              </Item>
            </Section>

            <Section
              id="resources"
              title="人・もの・金"
              hint="会社の現状と目指す状態"
              action={suggestButton('resources')}
              help="会社の人・もの・金について、現状（ASIS）、目指す状態（TOBE）、差分（GAP）を、1項目につき1行で記入します。GAP一覧の項目にも紐付けできます。業務の流れの ASIS / TOBE は業務フローの画面で作成します。"
            >
              <ResourceTables projectId={projectId} value={details.resources} links={links} onChange={data.saveRows} onDelete={data.deleteRows} footer={deletedRows} />
            </Section>

            <Section
              id="deciders"
              title="スポンサー・承認者"
              hint="ステークホルダー管理に登録した人から選択します"
              help="関係者の登録・編集は、ステークホルダー管理の画面で行います。ここでは、その中からスポンサーと承認者を選択します。"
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
              title="スコープ"
              hint="実施することと対象外"
              help="このプロジェクトで実施することと、実施しないことを1行ずつ記入します。対象外も書いておくと、後で認識のずれが起きません。"
            >
              <ScopeTable
                rows={details.scope}
                links={links}
                former={{ scopeIn: charter?.scopeIn ?? null, scopeOut: charter?.scopeOut ?? null }}
                onChange={(changes) => data.saveRows('scope', changes)}
                onDelete={(ids) => data.deleteRows('scope', ids)}
                onMoveText={() => {
                  if (!charter) return;
                  const items = scopeRowsFromText(charter, () => crypto.randomUUID());
                  saveCharter('scope:text', { scopeIn: null, scopeOut: null, details: { scope: { items } } });
                }}
                footer={deletedRows('scope')}
              />
            </Section>

            <Section
              id="budget"
              title="予算"
              hint="ロードマップのフェーズごと"
              help="ロードマップのフェーズごとに、時期と予算を入力します。ロードマップの画面にも同じ内容が表示されます。"
            >
              {roadmap.error && <Alert message={roadmap.error} />}
              <div id="phase-budget" className="lg:scroll-mt-6">
                {roadmap.phases && <PhasePlanTable title="予算" phases={roadmap.phases} onSaved={roadmap.onSaved} />}
              </div>
              <Item id="budget-note" title={BUDGET_NOTE.label}>
                <AutosaveText
                  label={BUDGET_NOTE.label}
                  value={charter?.budgetNote ?? ''}
                  placeholder={BUDGET_NOTE.example}
                  rows={2}
                  onSave={(value) => saveCharter('budgetNote', { budgetNote: value || null })}
                />
              </Item>
              <Link href={`/dashboard/projects/${projectId}/roadmap`} className="inline-block text-sm text-primary hover:underline">
                ロードマップを開く
              </Link>
            </Section>

            <Section id="related" title="関連項目" hint="他の画面で管理している項目" help="要求・GAP・制約・リスクなどの件数です。選択すると、それぞれの画面が開きます。">
              <RelatedLinks projectId={projectId} />
            </Section>

            <RelatedFiles projectId={projectId} />
          </EditGate>
          {suggesting && (
            <CharterSuggestDialog
              projectId={projectId}
              target={suggesting}
              details={details}
              people={data.stakeholders}
              onAdd={data.saveRows}
              onRestore={(table, id) => data.saveRows(table, [{ id, deleted: false }])}
              onClose={() => setSuggesting(null)}
            />
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 小さな部品
// ---------------------------------------------------------------------------

function Alert({ message, action, onAction }: { message: string; action?: string; onAction?: () => void }) {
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
      className="shrink-0 rounded-md border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 hover:border-primary"
    >
      <span className="whitespace-nowrap">
        {label}
        <span className="ml-1.5 font-semibold tabular-nums text-[#050f3e]">
          {`${progress.filled}/${progress.total}`}
        </span>
      </span>
      <span className="mt-0.5 block h-0.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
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
  action,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  help: string;
  /** 見出しの右に置くボタン */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card id={id} className="border-gray-200 bg-white lg:scroll-mt-6">
      <CardContent className="space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h2 className="text-sm font-semibold text-[#050f3e]">{title}</h2>
          <HelpTooltip text={help} />
          {hint && <span className="text-xs text-gray-500">{hint}</span>}
          {action && <span className="ml-auto">{action}</span>}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

/** 区画の中の1項目。id は、左のメニューから移る場所 */
function Item({ id, title, action, children }: { id: string; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div id={id} className="min-w-0 space-y-1.5 lg:scroll-mt-6">
      <SubHead title={title}>{action}</SubHead>
      {children}
    </div>
  );
}
