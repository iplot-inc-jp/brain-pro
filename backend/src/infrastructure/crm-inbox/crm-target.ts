import type { CrmInboxThread } from '@prisma/client';

/** 割り当て先を決めるために、スレッドと一緒に読むもの。 */
export const WITH_SOURCES = {
  company: { select: { projectId: true } },
  dealLinks: { select: { dealId: true, deal: { select: { projectId: true } } } },
} as const;

interface Sources {
  company: { projectId: string | null };
  dealLinks: Array<{ deal: { projectId: string | null } }>;
}
export type ThreadWithSources = Pick<
  CrmInboxThread,
  'kind' | 'ignored' | 'projectId' | 'customerChanged' | 'dealChanged'
> & Sources;

/** 何によって決まった割り当て先か: 人が選んだ / 案件のプロジェクト / お客様の既定 */
export type CrmVia = 'HAND' | 'DEAL' | 'CUSTOMER';
/** 人に見てもらう理由: お客様が替わった / 案件が替わった / 案件ごとにプロジェクトが違う */
export type CrmAttention = 'CUSTOMER_CHANGED' | 'DEAL_CHANGED' | 'DEALS_DISAGREE';

export interface Destination {
  projectId: string | null;
  via: CrmVia | null;
  attention: CrmAttention | null;
}

/**
 * 割り当て先の決まり（細かい指定が勝つ）: 人が選んだもの → 案件のプロジェクト → お客様の既定 → なし。
 *
 * CRM でお客様や案件が付け替えられたチャットには前の話が混ざるので、人が確かめるまで自動では入れない
 * （会議は丸ごと送り直されて混ざらないので、新しい案件・お客様に従う）。
 */
export function destination(thread: ThreadWithSources): Destination {
  if (thread.ignored) return { projectId: null, via: null, attention: null };
  const changed = thread.customerChanged ? 'CUSTOMER_CHANGED' : thread.dealChanged ? 'DEAL_CHANGED' : null;
  if (thread.projectId) return { projectId: thread.projectId, via: 'HAND', attention: changed };
  if (thread.kind === 'CHAT' && changed) return { projectId: null, via: null, attention: changed };
  return followed(thread);
}

export function targetProjectId(thread: ThreadWithSources): string | null {
  return destination(thread).projectId;
}

/** 人が何も選んでいないときの割り当て先。案件がいくつもあって食い違うときは決めない。 */
export function followed({ company, dealLinks }: Sources): Destination {
  const projects = Array.from(new Set(dealLinks.map((link) => link.deal.projectId).filter((id) => id !== null)));
  if (projects.length > 1) return { projectId: null, via: null, attention: 'DEALS_DISAGREE' };
  if (projects.length === 1) return { projectId: projects[0], via: 'DEAL', attention: null };
  return { projectId: company.projectId, via: company.projectId ? 'CUSTOMER' : null, attention: null };
}
