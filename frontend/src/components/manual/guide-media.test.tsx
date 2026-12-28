import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { ManualButton } from '@/components/ui/manual-dialog'
import { GUIDE_DOCUMENTS, GUIDE_MEDIA, formatDuration, guideMediaOf } from './guide-media'
import { GuideIntroMedia, GuideMediaLibrary } from './guide-media-view'
import { MANUAL_ENTRIES } from './manual-content'

afterEach(cleanup)

/** 動画をまだ作っていないマニュアル。動画を足したら、ここから外す。 */
const WITHOUT_VIDEO = ['screens', 'knowledge-documents', 'inquiries', 'decisions']

const inPublic = (url: string) => existsSync(join(process.cwd(), 'public', url))

describe('操作動画の一覧データ', () => {
  it('動画は公開の置き場所を指し、スライドと PDF は public にある', () => {
    expect(new Set(GUIDE_MEDIA.map((media) => media.id)).size).toBe(GUIDE_MEDIA.length)
    for (const media of GUIDE_MEDIA) {
      expect(media.video).toMatch(/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\/guide\/videos\/.+\.mp4$/)
      expect(media.seconds).toBeGreaterThan(5)
      expect(inPublic(media.slide), media.slide).toBe(true)
      expect(inPublic(media.thumb), media.thumb).toBe(true)
    }
    for (const doc of GUIDE_DOCUMENTS) expect(inPublic(doc.url), doc.url).toBe(true)
  })

  it('動画を作っていないものを除き、どのマニュアルにも動画が1本以上ある', () => {
    const missing = Object.keys(MANUAL_ENTRIES).filter((key) => guideMediaOf(key).length === 0)
    expect(missing.sort()).toEqual([...WITHOUT_VIDEO].sort())
    expect(guideMediaOf('flows').map((media) => media.id)).toEqual(['flows-1', 'flows-2', 'flows-3'])
    expect(guideMediaOf('does-not-exist')).toEqual([])
  })

  it('長さを分と秒で表す', () => {
    expect(formatDuration(84)).toBe('1:24')
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(9)).toBe('0:09')
  })
})

describe('マニュアルのダイアログ', () => {
  it('その機能の動画をすべて並べ、押すまで読み込まない', () => {
    render(<ManualButton feature="flows" />)
    fireEvent.click(screen.getByRole('button', { name: 'マニュアルを表示' }))
    const videos = Array.from(screen.getByRole('dialog').querySelectorAll('video'))
    expect(videos.map((video) => video.getAttribute('src'))).toEqual(
      guideMediaOf('flows').map((media) => media.video),
    )
    expect(videos.every((video) => video.getAttribute('preload') === 'none')).toBe(true)
  })

  it('動画を読み込めないときは、そのことを知らせる', () => {
    render(<ManualButton feature="dfd" />)
    fireEvent.click(screen.getByRole('button', { name: 'マニュアルを表示' }))
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.error(screen.getByLabelText('DFDの操作動画'))
    expect(screen.getByRole('alert').textContent).toContain('動画を読み込めませんでした')
  })
})

describe('ガイドの動画とスライド', () => {
  it('先頭にコンセプト動画と PDF を出す', () => {
    render(<GuideIntroMedia />)
    expect(screen.getByRole('button', { name: /コンセプト/ })).toBeTruthy()
    for (const doc of GUIDE_DOCUMENTS) {
      expect(screen.getByRole('link', { name: doc.title }).getAttribute('href')).toBe(doc.url)
    }
  })

  it('一覧から開くと動画が出て、スライドに切り替えられる', () => {
    render(<GuideMediaLibrary />)
    const [dfd] = guideMediaOf('dfd')
    fireEvent.click(screen.getByRole('button', { name: new RegExp(dfd.purpose) }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('video')?.getAttribute('src')).toBe(dfd.video)
    fireEvent.click(within(dialog).getByRole('button', { name: 'スライド' }))
    expect(dialog.querySelector('video')).toBeNull()
    expect(within(dialog).getByAltText('DFDのスライド').getAttribute('src')).toBe(dfd.slide)
  })

  it('機能名で絞り込み、合うものが無ければ知らせる', () => {
    render(<GuideMediaLibrary />)
    const box = screen.getByLabelText('操作動画を機能名で検索')
    fireEvent.change(box, { target: { value: 'ガント' } })
    expect(screen.getAllByRole('button')).toHaveLength(3)
    fireEvent.change(box, { target: { value: 'そんな機能' } })
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.getByText('「そんな機能」に該当する動画はありません。')).toBeTruthy()
  })
})
