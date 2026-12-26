import { describe, expect, it } from 'vitest'
import { lineDiff } from './line-diff'

const show = (before: string, after: string) =>
  lineDiff(before, after).map((l) => `${{ same: ' ', removed: '-', added: '+' }[l.kind]}${l.text}`)

describe('lineDiff', () => {
  it('同じ行は残し、消えた行と増えた行を並べる', () => {
    expect(show('あ\nい\nう', 'あ\nえ\nう\nお')).toEqual([' あ', '-い', '+え', ' う', '+お'])
  })

  it('同じ本文なら、違いはない', () => {
    expect(show('あ\nい', 'あ\nい')).toEqual([' あ', ' い'])
  })
})
