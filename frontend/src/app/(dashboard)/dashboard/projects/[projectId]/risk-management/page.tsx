'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import { PageHeader } from '@/components/ui/page-header';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ManualButton } from '@/components/ui/manual-dialog';
import { Button } from '@/components/ui/button';
import { Plus, ShieldAlert } from 'lucide-react';
import { RiskTableBoard } from './_components/risk-table-board';
import { useReadOnly } from '@/components/read-only-context';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';

/** リスクマネジメント。Risk テーブルの一覧・編集と、自動の点検・AI での洗い出し・見直し（RiskTableBoard）。 */
export default function RiskManagementPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();
  const [refreshKey, setRefreshKey] = useState(0);
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-blue-600" />
            リスクマネジメント
          </span>
        }
        description="起きるかもしれないことを洗い出し、大きさ・対応策・担当を決めて見守ります"
        help="リスクは「起きるかもしれないこと」です。起きやすさ（1〜5）と影響の大きさ（1〜5）をかけた値で大きさを決め、大きいものから手を打ちます。項目は PMBOK のリスクマネジメントに沿っています。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            {canEdit && (
              <Button onClick={() => setEditing('new')}>
                <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
                リスクを追加
              </Button>
            )}
            <HowToPanel
              steps={[
                '自分で書くときは、右上の「リスクを追加」を押すか、一覧のいちばん上の行に書いて Enter を押します。大きさなどは、あとで行を押して決められます。',
                '「自動の点検」には、開くだけで、期限切れの確認事項、担当のいないタスク、仮のままの決定などが並びます。押すと中身と最初の一歩が見え、「リスクに登録」で残せます。AI の料金はかかりません。',
                '「AIで洗い出す」を押すと、記録を読んで、まだ登録していないリスクを根拠つきで出します。会議を1つ選んだり、議事録を貼り付けたりもできます。',
                '記録が少ないときは「質問に答えて見つける」を押します。「はい・いいえ・わからない」で答えるだけで候補が出ます。',
                '大きさや対応策が空いているときは「空欄を AI で埋める」を押し、案を確かめて選びます。書いてある項目は変わりません。',
                '週に1回「見直しを始める」を押し、1件ずつ「変わらない・大きくなった・終わった」を選びます。',
                '「いま見るもの」と「大きさの分布」の数字を押すと、その分だけを一覧に出します。行を押すと編集でき、「保存して対応タスクを作る」でタスク管理に入れられます。',
              ]}
            />
            <ManualButton feature="risk-management" />
            <FeatureSectionIo
              projectId={projectId}
              sectionKey="risks"
              label="リスク"
              canEdit={canEdit}
              onDone={() => setRefreshKey((k) => k + 1)}
            />
          </>
        }
      />

      <RiskTableBoard key={refreshKey} projectId={projectId} editing={editing} setEditing={setEditing} />
    </div>
  );
}
