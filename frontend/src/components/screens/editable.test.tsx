import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReadOnlyProvider } from '@/components/read-only-context'
import { openPicker } from '@/components/ui/pick-field.fixture'
import { EditableLines, EditableRows, EditableText, LinkedNames } from './editable'

const columns = [
  { key: 'name' as const, label: '項目名' },
  { key: 'required' as const, label: '必須', kind: 'check' as const },
]
const rows = [{ name: '受注番号', required: true }, { name: '納期', required: false }]
type Row = (typeof rows)[number]
const permit = (canEdit: boolean, node: React.ReactNode) => (
  <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>{node}</ReadOnlyProvider>
)
const table = ({ canEdit = true, onSave = vi.fn() } = {}) => {
  const ui = (now: Row[]) =>
    permit(canEdit, <EditableRows title="項目" rows={now} blank={{ name: '', required: false }} columns={columns} emptyText="なし" onSave={onSave} />)
  const { rerender } = render(ui(rows))
  return { user: userEvent.setup(), onSave, answer: (now: Row[]) => rerender(ui(now)) }
}
const cell = (row: number, col: number) => within(screen.getAllByRole('row')[row]).getAllByRole('gridcell')[col - 1]
const paste = (text: string) => fireEvent.paste(document.activeElement!, { clipboardData: { getData: () => text } })
const names = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('gridcell')[0].textContent).filter(Boolean)

describe('EditableText', () => {
  it('入力欄から離れると、変わったときだけ保存する', () => {
    const onSave = vi.fn()
    render(<EditableText label="目的" value="旧" canEdit onSave={onSave} />)
    const input = screen.getByLabelText('目的')
    fireEvent.blur(input)
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: ' 新 ' } })
    fireEvent.blur(input)
    expect(onSave).toHaveBeenCalledWith('新')
  })

  it('必須の欄を空にしたら、元に戻して保存しない', () => {
    const onSave = vi.fn()
    render(<EditableText label="画面名" value="受注一覧" canEdit required onSave={onSave} />)
    const input = screen.getByLabelText('画面名')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.blur(input)
    expect(onSave).not.toHaveBeenCalled()
    expect(input).toHaveValue('受注一覧')
  })
})

describe('EditableRows', () => {
  afterEach(() => vi.restoreAllMocks())

  it('行を直す・上へ動かす・消す', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const { user, onSave } = table()
    await user.click(cell(2, 1))
    await user.keyboard('希望納期{Enter}')
    expect(onSave).toHaveBeenLastCalledWith([rows[0], { name: '希望納期', required: false }])
    await user.click(screen.getByRole('button', { name: '2行目を上へ' }))
    expect(onSave).toHaveBeenLastCalledWith([{ name: '希望納期', required: false }, rows[0]])
    expect(names()).toEqual(['希望納期', '受注番号'])
    await user.click(screen.getByRole('button', { name: '1行目を削除' }))
    expect(onSave).toHaveBeenLastCalledWith([rows[0]])
  })

  it('印は1回押すと付き、もう1回で外れる', async () => {
    const { user, onSave } = table()
    await user.click(screen.getByRole('checkbox', { name: '2行目の必須' }))
    expect(onSave).toHaveBeenLastCalledWith([rows[0], { name: '納期', required: true }])
    await user.click(screen.getByRole('checkbox', { name: '1行目の必須' }))
    expect(onSave).toHaveBeenLastCalledWith([{ name: '受注番号', required: false }, { name: '納期', required: true }])
  })

  it('Excel の表を貼ると、足りない行を足して1回で保存する', async () => {
    const { user, onSave } = table()
    await user.click(cell(2, 1))
    paste('納期\t必須\n数量\t○\n備考\t')
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith([rows[0], { name: '納期', required: true }, { name: '数量', required: true }, { name: '備考', required: false }])
  })

  it('続けて直している間に前の保存の返事が来ても、書いたものを戻さない。ほかからの変更は反映する', async () => {
    const { user, answer } = table()
    await user.click(cell(1, 1))
    await user.keyboard('一{Enter}二{Enter}')
    answer([{ name: '一', required: true }, rows[1]])
    expect(names()).toEqual(['一', '二'])
    answer([{ name: '一', required: true }, { name: '二', required: false }])
    answer([{ name: '他の人', required: false }])
    expect(names()).toEqual(['他の人'])
  })

  it('閲覧だけの人には、入力欄もボタンも出さない', () => {
    table({ canEdit: false })
    expect(screen.getByText('受注番号')).toBeInTheDocument()
    expect(cell(1, 2)).toHaveTextContent('○')
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    // 残るのは、長い文字の見せ方を選ぶ2つだけ
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['1行', '折り返し'])
  })
})

it('EditableLines は文字の配列で保存する', async () => {
  const onSave = vi.fn()
  const user = userEvent.setup()
  render(permit(true, <EditableLines label="ルール" values={['灰色で出す']} emptyText="なし" onSave={onSave} />))
  await user.click(cell(2, 1))
  await user.keyboard('50件ずつ出す{Enter}')
  expect(onSave).toHaveBeenCalledWith(['灰色で出す', '50件ずつ出す'])
})

describe('LinkedNames', () => {
  const props = {
    label: '業務フロー', values: ['受注登録', '未作成の流れ'], options: [{ id: 'f1', name: '受注登録' }],
    hrefOf: (o: { id: string }) => `/flows/${o.id}`, placeholder: '',
  }
  it('案件にある名前だけをリンクにする', () => {
    render(<LinkedNames {...props} canEdit={false} onSave={vi.fn()} />)
    expect(screen.getByRole('link', { name: '受注登録' })).toHaveAttribute('href', '/flows/f1')
    expect(screen.queryByRole('link', { name: '未作成の流れ' })).toBeNull()
    expect(screen.getByText('未作成の流れ')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
  })
  it('足す・外すで保存し、同じ名前は二重に足さない', () => {
    const onSave = vi.fn()
    render(<LinkedNames {...props} canEdit onSave={onSave} />)
    const picker = openPicker('追加する業務フロー')
    expect(picker.getByRole('option', { name: '受注登録' })).toBeDisabled()
    const search = picker.getByRole('combobox')
    fireEvent.change(search, { target: { value: '未作成の流れ' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(openPicker('追加する業務フロー').getByRole('combobox'), { target: { value: '出荷' } })
    fireEvent.click(screen.getByRole('option', { name: /出荷/ }))
    expect(onSave).toHaveBeenCalledWith(['受注登録', '未作成の流れ', '出荷'])
    fireEvent.click(screen.getByLabelText('業務フローから「未作成の流れ」を除外'))
    expect(onSave).toHaveBeenLastCalledWith(['受注登録'])
  })
})
