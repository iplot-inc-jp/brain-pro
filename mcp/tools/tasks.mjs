/**
 * タスク（WBS・推進）
 */

import { z } from 'zod';
import { wrap } from '../lib/api.mjs';

const issueType = z
  .enum(['EPIC', 'STORY', 'TASK', 'SUBTASK', 'BUG', 'OTHER'])
  .describe(
    '種別。EPIC=エピック（大きなまとまり） / STORY=ユーザーストーリー / TASK=タスク（既定） / SUBTASK=サブタスク / BUG=不具合',
  );
const status = z
  .enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'])
  .describe('ステータス（未着手 / 進行中 / 完了 / クローズ）');
const priority = z.enum(['HIGH', 'MEDIUM', 'LOW']).describe('優先度');

export function registerTools(server, call) {
  server.tool(
    'task_list',
    'プロジェクトのタスク一覧を取得する（フラットな tasks[] と dependencies[]）。WBS/ガントの元データ。' +
      'コメントは record_list / record_create（type=task_comment, parentId=タスクID）。',
    {
      projectId: z.string().describe('プロジェクトID'),
      issueNodeId: z.string().optional().describe('このイシューノードに紐付くタスクだけに絞る'),
    },
    wrap(({ projectId, ...query }) => call('GET', `/projects/${projectId}/tasks`, { query })),
  );

  server.tool(
    'task_get',
    'タスク詳細を取得する。',
    {
      id: z.string().describe('タスクID'),
    },
    wrap(({ id }) => call('GET', `/tasks/${id}`)),
  );

  server.tool(
    'task_create',
    'タスク（エピック・ストーリー・不具合なども含む）を作成する。parentId で WBS の親子化、epicId で所属エピック、' +
      'sprint / storyPoints でアジャイルの計画、issueNodeId / riskId / gapItemId でイシュー・リスク・GAPへの紐付けができる。' +
      'エピックは先に issueType=EPIC で作り、その ID を配下の epicId に指定する。',
    {
      projectId: z.string().describe('プロジェクトID'),
      title: z.string().describe('タスク名'),
      description: z.string().optional().describe('説明'),
      parentId: z.string().optional().describe('親タスクID（サブタスクにする場合）'),
      issueType: issueType.optional(),
      epicId: z.string().optional().describe('所属エピックのタスクID（issueType=EPIC のタスク）'),
      storyPoints: z.number().optional().describe('ストーリーポイント'),
      sprint: z.string().optional().describe('スプリント名（例: "Sprint 3"）。同じ名前のタスクが同じスプリントになる'),
      acceptanceCriteria: z.string().optional().describe('受け入れ条件 / 達成条件'),
      subProjectId: z.string().optional().describe('領域（サブプロジェクト）ID'),
      status: status.optional(),
      priority: priority.optional(),
      assigneeName: z.string().optional().describe('担当者名'),
      assigneeRoleId: z.string().optional().describe('担当ロールID'),
      issueNodeId: z.string().optional().describe('紐付けるイシューノードID（ISSUE/CAUSE/COUNTERMEASURE）'),
      riskId: z.string().optional().describe('紐付けるリスクID（リスク対応タスク）'),
      gapItemId: z.string().optional().describe('紐付けるGAP（課題）ID'),
      startDate: z.string().optional().describe('開始日（YYYY-MM-DD。日時を渡すと日本時間の日付になる）'),
      dueDate: z.string().optional().describe('期限日（YYYY-MM-DD。日時を渡すと日本時間の日付になる）'),
      progress: z.number().optional().describe('進捗（0-100）'),
      estimatedHours: z.number().optional().describe('予定工数（時間）'),
      actualHours: z.number().optional().describe('実績工数（時間）'),
      milestone: z.string().optional().describe('節目の名前（例: "要件定義完了"）。開始日と期限が同じ日（または片方だけ）のタスクは、ガントに ◆ で表示される'),
      category: z.string().optional().describe('カテゴリ'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/tasks`, { body })),
  );

  server.tool(
    'task_update',
    'タスクを更新する（種別・エピック・スプリント・ストーリーポイント・親付け替え・ステータス・進捗・期日・担当・並び順など）。' +
      'epicId / sprint / issueNodeId / riskId / gapItemId は null で紐付け解除、省略で変更なし。',
    {
      id: z.string().describe('タスクID'),
      title: z.string().optional().describe('タスク名'),
      description: z.string().nullable().optional().describe('説明（null で空に戻す）'),
      parentId: z.string().nullable().optional().describe('親タスクID（null でルート化）'),
      issueType: issueType.optional(),
      epicId: z.string().nullable().optional().describe('所属エピックのタスクID（null で解除）'),
      storyPoints: z.number().nullable().optional().describe('ストーリーポイント（null で解除）'),
      sprint: z.string().nullable().optional().describe('スプリント名（null で解除＝バックログへ戻す）'),
      acceptanceCriteria: z.string().nullable().optional().describe('受け入れ条件 / 達成条件'),
      subProjectId: z.string().nullable().optional().describe('領域（サブプロジェクト）ID（null で解除）'),
      status: status.optional(),
      priority: priority.optional(),
      assigneeName: z.string().nullable().optional().describe('担当者名（null で解除）'),
      assigneeRoleId: z.string().nullable().optional().describe('担当ロールID（null で解除）'),
      issueNodeId: z.string().nullable().optional().describe('イシューノードID（null で解除 / 省略で変更なし）'),
      riskId: z.string().nullable().optional().describe('リスクID（null で解除 / 省略で変更なし）'),
      gapItemId: z.string().nullable().optional().describe('GAP（課題）ID（null で解除 / 省略で変更なし）'),
      startDate: z.string().nullable().optional().describe('開始日（YYYY-MM-DD）'),
      dueDate: z.string().nullable().optional().describe('期限日（YYYY-MM-DD）'),
      progress: z.number().optional().describe('進捗（0-100）'),
      estimatedHours: z.number().nullable().optional().describe('予定工数（時間）'),
      actualHours: z.number().nullable().optional().describe('実績工数（時間）'),
      milestone: z.string().nullable().optional().describe('マイルストーン'),
      category: z.string().nullable().optional().describe('カテゴリ'),
      order: z.number().optional().describe('並び順'),
    },
    wrap(({ id, ...body }) => call('PUT', `/tasks/${id}`, { body })),
  );

  server.tool(
    'task_bulk_update',
    '複数タスクを 1 回でまとめて更新する（スプリントへの割り当て・エピックの付け替え・日程の一括変更・並べ替えなど）。' +
      '1 件でも不正なら何も変更しない。null で解除、省略で変更なし。',
    {
      projectId: z.string().describe('プロジェクトID'),
      updates: z
        .array(
          z.object({
            id: z.string().describe('タスクID'),
            parentId: z.string().nullable().optional().describe('親タスクID'),
            issueType: issueType.optional(),
            epicId: z.string().nullable().optional().describe('所属エピックのタスクID'),
            storyPoints: z.number().nullable().optional().describe('ストーリーポイント'),
            sprint: z.string().nullable().optional().describe('スプリント名'),
            status: status.optional(),
            priority: priority.optional(),
            assigneeName: z.string().nullable().optional().describe('担当者名'),
            assigneeRoleId: z.string().nullable().optional().describe('担当ロールID'),
            subProjectId: z.string().nullable().optional().describe('領域（サブプロジェクト）ID'),
            startDate: z.string().nullable().optional().describe('開始日（YYYY-MM-DD）'),
            dueDate: z.string().nullable().optional().describe('期限日（YYYY-MM-DD）'),
            progress: z.number().optional().describe('進捗（0-100）'),
            milestone: z.string().nullable().optional().describe('マイルストーン名'),
            category: z.string().nullable().optional().describe('カテゴリ'),
            order: z.number().optional().describe('並び順'),
          }),
        )
        .describe('更新するタスク'),
    },
    wrap(({ projectId, updates }) => call('PUT', `/projects/${projectId}/tasks/bulk`, { body: { updates } })),
  );

  server.tool(
    'task_baseline_set',
    '現在の日程をベースライン（承認済みの計画）として記録する。以後、ガントに計画とのずれが表示される。' +
      '計画が固まった時点や、変更が承認された時点で呼ぶ。clear=true で消去。',
    {
      projectId: z.string().describe('プロジェクトID'),
      taskIds: z.array(z.string()).optional().describe('対象のタスクID（省略でプロジェクト全体）'),
      clear: z.boolean().optional().describe('true でベースラインを消す'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/tasks/baseline`, { body })),
  );

  server.tool(
    'task_delete',
    'タスクを削除する（子タスク・依存関係はカスケード削除）。',
    {
      id: z.string().describe('タスクID'),
    },
    wrap(({ id }) => call('DELETE', `/tasks/${id}`)),
  );

  server.tool(
    'task_dependency_add',
    'タスク依存を追加する（id のタスクを後続として、predecessorId の先行タスクに依存させる）。' +
      '既にある組に対して呼ぶと、依存タイプ / ラグを変更する。循環する依存と親子間の依存は拒否される。',
    {
      id: z.string().describe('後続タスクID'),
      predecessorId: z.string().describe('先行タスクID'),
      type: z
        .enum(['FS', 'SS', 'FF', 'SF'])
        .optional()
        .describe(
          '依存タイプ。FS=先行が終わったら開始（既定） / SS=先行が始まったら開始 / FF=先行が終わったら終了 / SF=先行が始まったら終了',
        ),
      lagDays: z.number().int().optional().describe('ラグ（日）。例: 2=2日空ける / -1=1日前倒し'),
    },
    wrap(({ id, ...body }) => call('POST', `/tasks/${id}/dependencies`, { body })),
  );

  server.tool(
    'task_dependency_remove',
    'タスク依存を削除する。依存IDは task_list の dependencies[].id。',
    {
      dependencyId: z.string().describe('依存ID'),
    },
    wrap(({ dependencyId }) => call('DELETE', `/tasks/dependencies/${dependencyId}`)),
  );

  server.tool(
    'task_suggest_from_meeting',
    '会議の議事録・決定事項・ネクストアクションから、やることを開始日・期限つきの案にする。' +
      '登録済みのタスクの日程・マイルストーン・これからの会議・期限・休み（祝日と年末年始）を AI が見て日付を決める。登録はしない。' +
      '採用するものは、taskId が null なら task_create、taskId があれば task_update で日付を入れ、predecessors は task_dependency_add でつなぐ。' +
      '開始日と期限が同じタスクに milestone を入れると、ガントではマイルストーンそのもの（◆）になるので、1日だけの作業には入れない。' +
      '戻り値の known は、登録済み（ACTIVE=進行中 / DONE=終わった）か、前に削除された（DELETED）ため、新しい候補に入れなかったもの。' +
      'warnings には日程の問題が入る。Brain Pro に設定された AI の鍵を使い、1〜2分かかることがある。',
    {
      projectId: z.string().describe('プロジェクトID'),
      meetingOccurrenceId: z.string().optional().describe('実会議の id（meeting_occurrence_list で取得）'),
      meetingText: z.string().optional().describe('貼り付ける議事録や文字起こし。登録していない会議のときに使う'),
      focus: z.string().optional().describe('日程で考えてほしいこと（例: 年内は動けない）'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/tasks/suggest-from-meeting`, { body })),
  );

  server.tool(
    'task_suggest_from_gaps',
    'GAP（現状と目指す姿の差）を、埋めるためのタスクに分け、開始日・期限つきの案にする。全体の日程・マイルストーン・期限・休みを AI が見て日付を決める。登録はしない。' +
      'GAP一覧の項目なら gapItemId だけを、まだ登録していない GAP（背景・目的の人・もの・金など）なら内容を渡す。' +
      '戻り値の gapIndex は、渡した gaps の何番目か（0 から）。採用するものは task_create に gapItemId を付けて登録すると、GAP に紐付く。ほかの見方は task_suggest_from_meeting と同じ。' +
      'Brain Pro に設定された AI の鍵を使い、1〜2分かかることがある。',
    {
      projectId: z.string().describe('プロジェクトID'),
      gaps: z
        .array(
          z.object({
            gapItemId: z.string().optional().describe('GAP一覧の項目の id（gap_list で取得）。渡すと、登録してある内容を読む'),
            businessArea: z.string().optional().describe('業務領域・項目の名前'),
            asisDescription: z.string().optional().describe('現状（ASIS）'),
            tobeDescription: z.string().optional().describe('目指す姿（TOBE）'),
            gapDescription: z.string().optional().describe('差（GAP）'),
          }),
        )
        .min(1)
        .max(50)
        .describe('タスクに分ける GAP'),
      focus: z.string().optional().describe('日程で考えてほしいこと（例: 年内は動けない）'),
    },
    wrap(({ projectId, ...body }) => call('POST', `/projects/${projectId}/tasks/suggest-from-gaps`, { body })),
  );

  server.tool(
    'meeting_task_draft_list',
    'CRM から届いた会議について、AI が自動で作ってあるタスク候補の一覧。会議ごとに { occurrenceId, title, heldAt, status, count, error }。' +
      'status は PENDING=作成中 / READY=確認待ち / FAILED=作成できなかった（理由は error） / DONE=確認済み。count は、まだ登録していない候補の件数。',
    { projectId: z.string().describe('プロジェクトID') },
    wrap(({ projectId }) => call('GET', `/projects/${projectId}/meeting-task-drafts`)),
  );

  server.tool(
    'meeting_task_draft_get',
    '1つの会議に、自動で作ってあるタスク候補。中身は task_suggest_from_meeting の戻り値と同じで、AI は使わないので料金はかからない。' +
      '候補を作ったあとに登録・削除・完了したものは除いてあり、warnings は、いまの全体の日程で見直してある。' +
      '人に確認してもらってから、新しいものは task_create、既存のタスクの日付だけのもの（taskId つき）は task_update で登録し、終わったら meeting_task_draft_finish を呼ぶ。',
    {
      projectId: z.string().describe('プロジェクトID'),
      meetingOccurrenceId: z.string().describe('実会議の id（meeting_task_draft_list の occurrenceId）'),
    },
    wrap(({ projectId, meetingOccurrenceId }) => call('GET', `/projects/${projectId}/meeting-task-drafts/${meetingOccurrenceId}`)),
  );

  server.tool(
    'meeting_task_draft_finish',
    '自動で作ってあるタスク候補を、確認済みにする（必要なものを登録したあと、または、どれも登録しないと人が決めたとき）。候補は消えない。done: false で、確認待ちに戻せる。',
    {
      projectId: z.string().describe('プロジェクトID'),
      meetingOccurrenceId: z.string().describe('実会議の id'),
      done: z.boolean().optional().describe('省略すると true（確認済み）'),
    },
    wrap(({ projectId, meetingOccurrenceId, done = true }) =>
      call('PATCH', `/projects/${projectId}/meeting-task-drafts/${meetingOccurrenceId}`, { body: { done } })),
  );

  server.tool(
    'task_dates_check',
    'これから入れる日付を、プロジェクト全体の日程と見比べる。保存はしない。AI は使わず、料金もかからない。' +
      'マイルストーンに間に合わない・休みに当たる・先に終わらせるタスクより早く始まる・同じ人の仕事が重なりすぎる・期限が過ぎている、を warnings に、渡した順で返す。' +
      'milestones にはマイルストーンの名前と日付が入る。自分でタスクの日程を考えたときは、task_create や task_bulk_update の前にこれで確かめる。',
    {
      projectId: z.string().describe('プロジェクトID'),
      tasks: z.array(z.object({
        taskId: z.string().optional().describe('登録済みのタスクの日付を直すときの id'),
        title: z.string().optional(),
        startDate: z.string().optional().describe('YYYY-MM-DD'),
        dueDate: z.string().optional().describe('YYYY-MM-DD'),
        assigneeName: z.string().optional().describe('担当者名'),
        milestone: z.string().optional().describe('間に合わせるマイルストーンの名前'),
        predecessorIds: z.array(z.string()).optional().describe('先に終わらせる、登録済みのタスクの id'),
        predecessorIndexes: z.array(z.number().int().min(0)).optional().describe('先に終わらせるものが、この一覧の何番目か（0 から）'),
      })).max(200).describe('空の配列なら、マイルストーンの一覧だけを返す'),
    },
    wrap(({ projectId, tasks }) => call('POST', `/projects/${projectId}/tasks/check-dates`, { body: { tasks } })),
  );

  server.tool(
    'task_generate_from_issue_tree',
    'イシューツリーの打ち手・行動ノードから、タスクをまとめて作る（親子関係と論点への紐付けも引き継ぐ）。' +
      'すでにタスクになっているノードと、保留・不採用の打ち手は飛ばす。同じ内容のタスクがもうあるときは、作らずに task_update の issueNodeId でつなぐ。' +
      '前にタスクを削除したノードも飛ばす（nodeIds で選んだときは作る）。戻り値は { created, skipped, known }。known が、削除済みのため飛ばしたもの。',
    {
      projectId: z.string().describe('プロジェクトID'),
      issueTreeId: z.string().describe('イシューツリーID'),
      nodeIds: z.array(z.string()).max(1000).optional().describe('このノードだけをタスクにする（省略すると、まだタスクの無い打ち手・行動すべて）'),
    },
    wrap(({ projectId, ...body }) =>
      call('POST', `/projects/${projectId}/tasks/generate-from-issue-tree`, { body }),
    ),
  );

  server.tool(
    'task_import_csv',
    'Backlog または Jira から書き出した課題CSVをタスクとして取り込む。課題キーで照合するので、' +
      '同じCSVをもう一度取り込むと二重に作らず更新する。戻り値は { created, updated, skipped, errors }。',
    {
      projectId: z.string().describe('プロジェクトID'),
      source: z.enum(['BACKLOG', 'JIRA']).describe('CSVの書き出し元'),
      csv: z.string().describe('CSVの中身（ヘッダー行を含む）'),
    },
    wrap(({ projectId, source, csv }) =>
      source === 'JIRA'
        ? call('POST', `/projects/${projectId}/tasks/import-jira`, { body: { csv } })
        : call('POST', `/projects/${projectId}/tasks/import-backlog`, { body: { csv } }),
    ),
  );
}
