import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, RANGES, loadSettings, saveSettings } from './knowledge-graph-settings'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('図の設定', () => {
  it('保存した値を、次に開いたときに使う', () => {
    saveSettings({ ...DEFAULT_SETTINGS, showTags: false, excludedKinds: ['ORG'], distance: 90 })
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, showTags: false, excludedKinds: ['ORG'], distance: 90 })
  })

  it('保存が無い、壊れている、読めないときは、初期値にする', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    localStorage.setItem('knowledge-graph-settings', '{oops')
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied') })
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
  })

  it('型の違う値は初期値に、範囲の外の値は端の値にする', () => {
    localStorage.setItem('knowledge-graph-settings', JSON.stringify({ arrows: 'yes', excludedKinds: [1, 'ORG'], dotSize: 999, repel: null, unknown: 1 }))
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, excludedKinds: ['ORG'], dotSize: RANGES.dotSize.max })
  })

  it('保存できなくても、止まらない', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow()
  })
})
