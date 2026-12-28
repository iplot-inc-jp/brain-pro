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
        description="発生しうる事象を抽出し、大きさ・対応策・担当を設定して管理します"
        help="リスクは「発生しうる事象」です。発生確率（1〜5）と影響度（1〜5）を掛けた値で大きさを決定し、大きいものから対応します。項目は PMBOK のリスクマネジメントに沿っています。"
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
                '手動の場合は、右上の「リスクを追加」を押すか、一覧の最上部の行に入力して Enter を押します。大きさなどは、後から行を押して設定できます。',
                '「自動点検」には、期限切れの確認事項、担当のいないタスク、仮のままの決定などが自動で並びます。押すと内容と最初の一歩を確認でき、「リスクに登録」で記録できます。AI の料金はかかりません。',
                '「AIで抽出」を押すと、記録から未登録のリスクを根拠付きで抽出します。会議を1つ選択することも、議事録を貼り付けることもできます。',
                '記録が少ないときは「質問から抽出」を押します。「はい・いいえ・わからない」の回答だけで候補が表示されます。',
                '大きさや対応策が空欄のときは「空欄を AI で埋める」を押し、案を確認して選択します。入力済みの項目は変わりません。',
                '週に1回「見直しを開始」を押し、1件ずつ「変化なし・拡大・終了」を選択します。',
                '「要確認」と「大きさの分布」の数字を押すと、該当分だけを一覧に表示します。行を押すと編集でき、「保存して対応タスクを作成」でタスク管理に追加できます。',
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
