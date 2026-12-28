/** 背景・目的ページの区画。id は、ページ内の場所（#background など）。左のメニューにも同じ並びで出す。 */
export const BACKGROUND_SECTIONS = [
  { id: 'background', label: '背景' },
  { id: 'purpose', label: '目的' },
  { id: 'success', label: '成功基準' },
  { id: 'resources', label: '人・もの・金' },
  { id: 'deciders', label: 'スポンサー・承認者' },
  { id: 'scope', label: 'スコープ' },
  { id: 'budget', label: '予算' },
  { id: 'related', label: '関連項目' },
  { id: 'files', label: '関連資料' },
] as const;
