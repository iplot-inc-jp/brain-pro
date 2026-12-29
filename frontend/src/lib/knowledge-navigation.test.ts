import { describe, expect, it } from 'vitest'

import { buildKnowledgeNavigation } from './knowledge-navigation'

describe('buildKnowledgeNavigation', () => {
  it('keeps Background and Purpose standalone and creates a dedicated Knowledge group', () => {
    const navigation = buildKnowledgeNavigation('project-1')

    expect(navigation.background.label).toBe('背景・目的')
    expect(navigation.background.items.map((item) => item.name)).toEqual(['背景・目的'])
    // ページの中の場所も、メニューから選べる
    const sections = navigation.background.items[0].children ?? []
    expect(sections.slice(0, 3)).toMatchObject([
      { name: '背景', hash: 'background' },
      { name: '目的', hash: 'purpose' },
      { name: '成功基準', hash: 'success' },
    ])
    // 区画の中の項目まで選べる
    expect(sections[1].children).toEqual([
      { name: 'まとめ', hash: 'purposeSummary' },
      { name: '会社の方針・経営目標との関連', hash: 'strategy' },
      { name: '実現すること', hash: 'outcome' },
      { name: '数値目標', hash: 'goals' },
    ])
    expect(sections.map((section) => section.children?.length ?? 0)).toEqual([5, 4, 2, 3, 2, 0, 2, 0, 0])
    expect(navigation.knowledge.label).toBe('ナレッジ')
    expect(navigation.knowledge.items.map((item) => item.name)).toEqual([
      'チャット履歴',
      'リソース履歴',
      'フォルダ',
      '文書閲覧',
      'ナレッジ取込',
      'ナレッジグラフ',
      'ナレッジ一覧編集',
      'RAG索引',
      'ナレッジ設定',
    ])
  })

  it('places the folder workspace after resource history', () => {
    const items = buildKnowledgeNavigation('project-1').knowledge.items
    const resourceIndex = items.findIndex((item) => item.name === 'リソース履歴')
    expect(items[resourceIndex + 1]).toMatchObject({
      name: 'フォルダ',
      href: '/dashboard/projects/project-1/knowledge/folders',
    })
  })

  it('scopes every navigation target to the selected project', () => {
    const navigation = buildKnowledgeNavigation('project/with space')
    const items = [...navigation.background.items, ...navigation.knowledge.items]

    expect(items.every((item) => item.href.startsWith(
      '/dashboard/projects/project%2Fwith%20space/',
    ))).toBe(true)
    expect(navigation.knowledge.items.find((item) => item.name === 'ナレッジ一覧編集')?.children)
      .toEqual([
        { name: 'ノード', tab: 'nodes' },
        { name: '文書', tab: 'documents' },
        { name: '関係', tab: 'relations' },
      ])
  })
})
