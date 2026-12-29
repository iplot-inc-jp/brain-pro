import { CHARTER_LISTS, type CharterListSpec } from '@/lib/charter-lists';

export interface BackgroundSection {
  id: string;
  label: string;
  /** 区画の中の項目 */
  children?: readonly { id: string; label: string }[];
}

const lists = (section: CharterListSpec['section']) =>
  CHARTER_LISTS.filter((list) => list.section === section).map(({ key, label, short }) => ({ id: key, label: short ?? label }));

/** 背景・目的ページの区画と、その中の項目。id は、ページ内の場所（#background など）。左のメニューにも同じ並びで出す。 */
export const BACKGROUND_SECTIONS: readonly BackgroundSection[] = [
  { id: 'background', label: '背景', children: lists('background') },
  { id: 'purpose', label: '目的', children: [...lists('purpose'), { id: 'goals', label: '数値目標' }] },
  { id: 'success', label: '成功基準', children: [...lists('success'), { id: 'criteria', label: '成功基準の表' }] },
  {
    id: 'resources',
    label: '人・もの・金',
    children: [
      { id: 'people', label: '人' },
      { id: 'assets', label: 'もの' },
      { id: 'money', label: '金' },
    ],
  },
  {
    id: 'deciders',
    label: 'スポンサー・承認者',
    children: [
      { id: 'sponsor', label: 'スポンサー' },
      { id: 'approver', label: '承認者' },
    ],
  },
  { id: 'scope', label: 'スコープ' },
  {
    id: 'budget',
    label: '予算',
    children: [
      { id: 'phase-budget', label: 'フェーズ別の予算' },
      { id: 'budget-note', label: '予算の補足' },
    ],
  },
  { id: 'related', label: '関連項目' },
  { id: 'files', label: '関連資料' },
];
