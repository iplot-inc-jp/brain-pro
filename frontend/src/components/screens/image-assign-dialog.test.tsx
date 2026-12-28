import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { pick, pickField } from '@/components/ui/pick-field.fixture'
import { ImageAssignDialog } from './image-assign-dialog'
import { screenApi, type ScreenSpec } from '@/lib/screens'

const spec = (id: string, code: string, images: Array<{ id: string; filename: string }> = []) =>
  ({ id, code, name: `画面${code}`, images }) as unknown as ScreenSpec
const screens = [spec('a', 'S-01', [{ id: 'old', filename: 'S-01_一覧.png' }]), spec('b', 'S-02')]
const png = (name: string, size = 10) => {
  const file = new File(['x'], name, { type: 'image/png' })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

function open() {
  const onChanged = vi.fn()
  render(<ImageAssignDialog projectId="p1" screens={screens} onClose={() => undefined} onChanged={onChanged} />)
  const choose = (files: File[]) =>
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files } })
  return { onChanged, choose }
}

beforeEach(() => {
  vi.restoreAllMocks()
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
})

describe('ImageAssignDialog', () => {
  it('ファイル名の画面 ID で振り分け、合わないものは手で選んでから登録する', async () => {
    const upload = vi.spyOn(screenApi, 'uploadImage').mockResolvedValue({} as never)
    vi.spyOn(screenApi, 'removeImage').mockResolvedValue()
    const { choose, onChanged } = open()
    choose([png('S-02_登録.png'), png('メモ.png')])

    expect(pickField('S-02_登録.png の画面')).toHaveTextContent('S-02 画面S-02')
    expect(pickField('メモ.png の画面')).toHaveTextContent('画面を選択してください')
    expect(screen.getByRole('button', { name: '1 枚を登録' })).toBeEnabled()

    await pick('メモ.png の画面', /S-01/)
    fireEvent.click(screen.getByRole('button', { name: '2 枚を登録' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(upload.mock.calls.map(([, id, file]) => [id, file.name]).sort()).toEqual([
      ['a', 'メモ.png'],
      ['b', 'S-02_登録.png'],
    ])
  })

  it('同じ名前の画像は、新しい画像を登録してから古いものを外す', async () => {
    const order: string[] = []
    vi.spyOn(screenApi, 'uploadImage').mockImplementation(async () => (order.push('upload'), {} as never))
    vi.spyOn(screenApi, 'removeImage').mockImplementation(async (id) => void order.push(`remove ${id}`))
    const { choose, onChanged } = open()
    choose([png('S-01_一覧.png')])
    expect(screen.getByText(/置き換えます/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '1 枚を登録' }))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(order).toEqual(['upload', 'remove old'])
  })

  it('失敗したものは理由を出して残し、もう一度送れる', async () => {
    vi.spyOn(screenApi, 'uploadImage').mockRejectedValue(new Error('通信できませんでした'))
    const remove = vi.spyOn(screenApi, 'removeImage')
    const { choose } = open()
    choose([png('S-01_一覧.png')])
    fireEvent.click(screen.getByRole('button', { name: '1 枚を登録' }))
    expect(await screen.findByText('通信できませんでした')).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('button', { name: '1 枚を登録' })).toBeEnabled())
  })

  it('4MB を超える画像は送らない', () => {
    const { choose } = open()
    choose([png('S-02_大きい.png', 5 * 1024 * 1024)])
    expect(screen.getByText(/4MB を超えています/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '登録' })).toBeDisabled()
  })
})
