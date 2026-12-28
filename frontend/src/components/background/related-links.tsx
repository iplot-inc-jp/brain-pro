'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { charterApi, type CharterRelatedCounts } from '@/lib/pmbok';

/** label = 憲章としての項目名、page = 実際に管理している画面の名前。 */
const LINKS: {
  label: string;
  page: string;
  path: string;
  count: (c: CharterRelatedCounts) => string;
}[] = [
  { label: '要求', page: '要求定義', path: 'requirements', count: (c) => `${c.requirements}件` },
  {
    label: '範囲・対象外の内訳',
    page: 'GAP（課題）',
    path: 'gap-items',
    count: (c) => `${c.gaps}件（うちスコープ外 ${c.gapsOutOfScope}件）`,
  },
  {
    label: '前提と制約',
    page: '制約条件',
    path: 'constraints',
    count: (c) => `前提 ${c.assumptions}件・制約 ${c.constraints}件（うち予算 ${c.budgetConstraints}件）`,
  },
  {
    label: '主なマイルストーン',
    page: 'WBS/ガント',
    path: 'tasks/gantt',
    count: (c) => `マイルストーン付きタスク ${c.milestones}件`,
  },
  { label: '主なリスク', page: 'リスクマネジメント', path: 'risk-management', count: (c) => `${c.risks}件` },
  { label: '継続して測定する指標', page: '業務KPI', path: 'business-kpi', count: (c) => `${c.kpis}件` },
];

/** ほかの画面で管理している項目への案内。ここでは中身を持たず、件数だけを出す。 */
export function RelatedLinks({ projectId }: { projectId: string }) {
  const [counts, setCounts] = useState<CharterRelatedCounts | null>(null);

  useEffect(() => {
    let cancelled = false;
    // 件数が取れなくても、リンクとしては使えるのでそのまま出す。
    charterApi
      .related(projectId)
      .then((c) => !cancelled && setCounts(c))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {LINKS.map((link) => (
        <li key={link.path}>
          <Link
            href={`/dashboard/projects/${projectId}/${link.path}`}
            className="flex h-full items-center gap-2 rounded-md border border-gray-200 px-3 py-2 hover:border-primary hover:bg-blue-50/40"
          >
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-gray-800">{link.label}</span>
              <span className="block text-xs text-gray-500">{link.page}</span>
              {counts && <span className="mt-0.5 block text-xs text-[#050f3e]">{link.count(counts)}</span>}
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
