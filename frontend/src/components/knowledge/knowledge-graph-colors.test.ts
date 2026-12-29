import { describe, expect, it } from 'vitest'
import { kindColorOnDark, nodeColorOnDark } from './knowledge-graph-colors'

describe('暗い図の上での色', () => {
  it('種類ごとの色にする。知らない種類は「その他」の色', () => {
    expect(nodeColorOnDark({ type: 'TAG' })).toBe(kindColorOnDark('TAG'))
    expect(nodeColorOnDark({ type: 'ENTITY', entityKind: 'ORG', color: ' ' })).toBe(kindColorOnDark('ORG'))
    expect(nodeColorOnDark({ type: 'ENTITY', entityKind: '新しい種類' })).toBe(kindColorOnDark('OTHER'))
  })

  it('手で選んだ色を使う。暗すぎる色だけ明るくする', () => {
    expect(nodeColorOnDark({ type: 'TAG', color: '#ffd54a' })).toBe('#ffd54a')
    expect(nodeColorOnDark({ type: 'TAG', color: '#000000' })).toBe('#737373')
    expect(nodeColorOnDark({ type: 'TAG', color: 'tomato' })).toBe('tomato')
  })
})
