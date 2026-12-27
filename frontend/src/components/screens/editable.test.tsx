import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { openPicker } from '@/components/ui/pick-field.fixture'
import { EditableLines, EditableRows, EditableText, LinkedNames } from './editable'

const columns = [
  { key: 'name' as const, label: '項目名' },
  { key: 'required' as const, label: '必須', kind: 'check' as const },
]
const rows = [{ name: '受注番号', required: true }, { name: '納期', required: false }]
const table = (props: Partial<Parameters<typeof EditableRows<(typeof rows)[number]>>[0]> = {}) => {
  const onSave = vi.fn()
  render(
    <EditableRows rows={rows} blank={{ name: '', required: false }} columns={columns} canEdit addLabel="足す" emptyText="なし" onSave={onSave} {...props} />,
  )
  return onSave
}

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
  it('行を直す・消す・上へ動かす', () => {
    const onSave = table()
    const name = screen.getByLabelText('2行目の項目名')
    fireEvent.change(name, { target: { value: '希望納期' } })
    fireEvent.blur(name)
    expect(onSave).toHaveBeenLastCalledWith([rows[0], { name: '希望納期', required: false }])
    fireEvent.click(screen.getByLabelText('2行目を上へ'))
    expect(onSave).toHaveBeenLastCalledWith([{ name: '希望納期', required: false }, rows[0]])
    fireEvent.click(screen.getByLabelText('1行目を消す'))
    expect(onSave).toHaveBeenLastCalledWith([rows[0]])
  })

  it('足しただけの空の行は保存しない', () => {
    const onSave = table()
    fireEvent.click(screen.getByRole('button', { name: '足す' }))
    fireEvent.blur(screen.getByLabelText('3行目の項目名'))
    expect(onSave).not.toHaveBeenCalled()
  })

  it('閲覧だけの人には、入力欄もボタンも出さない', () => {
    table({ canEdit: false })
    expect(screen.getByText('受注番号')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    // 残るのは、長い文字の見せ方を選ぶ2つだけ
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['1行', '折り返す'])
  })
})

it('EditableLines は文字の配列で保存する', () => {
  const onSave = vi.fn()
  render(<EditableLines label="決まりごと" values={['灰色で出す']} canEdit addLabel="足す" emptyText="なし" onSave={onSave} />)
  fireEvent.click(screen.getByRole('button', { name: '足す' }))
  const line = screen.getByLabelText('2行目の決まりごと')
  fireEvent.change(line, { target: { value: '50件ずつ出す' } })
  fireEvent.blur(line)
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
    const picker = openPicker('足す業務フロー')
    expect(picker.getByRole('option', { name: '受注登録' })).toBeDisabled()
    const search = picker.getByRole('combobox')
    fireEvent.change(search, { target: { value: '未作成の流れ' } })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(openPicker('足す業務フロー').getByRole('combobox'), { target: { value: '出荷' } })
    fireEvent.click(screen.getByRole('option', { name: /出荷/ }))
    expect(onSave).toHaveBeenCalledWith(['受注登録', '未作成の流れ', '出荷'])
    fireEvent.click(screen.getByLabelText('業務フローから「未作成の流れ」を外す'))
    expect(onSave).toHaveBeenLastCalledWith(['受注登録'])
  })
})
