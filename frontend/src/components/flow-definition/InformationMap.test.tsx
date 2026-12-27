import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('@/lib/cruoa', async (orig) => ({ ...(await orig<typeof import('@/lib/cruoa')>()), cruoaApi: api }));
vi.mock('@/components/masters/IoAttachmentsPanel', () => ({ IoAttachmentsPanel: () => <p>見本のファイル</p> }));

import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick } from '@/components/ui/pick-field.fixture';
import type { InformationType } from '@/lib/dfd';
import type { FlowMap, ManualMap } from '@/lib/cruoa';
import { InformationMap } from './InformationMap';

const fromFlow: FlowMap = {
  cols: [{ roleId: 'sales', name: '営業', type: 'HUMAN' }],
  rows: [
    { kind: 'INFORMATION', id: 'report', name: '日報', category: 'DOCUMENT', fileCount: 1, elsewhere: [{ flowId: 'f2', name: '月次報告', tags: ['R'], sameWork: false }],
      cells: [{ roleId: 'sales', tags: ['C'], from: [{ no: 3, label: '日報にする', tag: 'C' }] }] },
    { kind: 'TABLE', id: 't1', name: '商談の記録', category: null, fileCount: 0, elsewhere: [], cells: [{ roleId: 'sales', tags: ['C'], from: [{ no: 1, label: '録音する', tag: 'C' }] }] },
  ],
};
const none: ManualMap = { cols: [], rows: [], cells: [] };
const type = (id: string, name: string, category: InformationType['category']) => ({ id, name, category, attachmentCount: 0 }) as InformationType;

function show(manual: ManualMap = none, canEdit = true, failure?: Error) {
  api.get.mockReset();
  if (failure) api.get.mockRejectedValue(failure);
  else api.get.mockResolvedValue({ ...manual, fromFlow });
  const props = {
    flowId: 'f1', projectId: 'p1', version: 0,
    informationTypes: [type('report', '日報', 'DOCUMENT'), type('plan', '計画', 'INFORMATION')],
    roles: [{ id: 'sales', name: '営業', type: 'HUMAN' }, { id: 'boss', name: '課長', type: 'HUMAN' }],
    onCreateInformationType: vi.fn(async (name: string) => type('new', name, 'INFORMATION')),
  };
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}><InformationMap {...props} /></ReadOnlyProvider>,
  );
  return props;
}
const saved = async () => {
  await waitFor(() => expect(api.save).toHaveBeenCalled(), { timeout: 2000 });
  return api.save.mock.lastCall![1] as ManualMap;
};

describe('情報の地図', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.save.mockResolvedValue({});
  });

  it('フロー図から分かる情報・担当・印と、ほかの業務フロー、確かめることを、何も入れなくても出す', async () => {
    show();
    const report = within((await screen.findByRole('button', { name: '日報（帳票・見本1件）' })).closest('tr')!);
    expect(report.getByRole('button', { name: '日報 × 営業：作成' })).toBeTruthy();
    expect(report.getByRole('link', { name: '月次報告' })).toBeTruthy();
    const table = within(screen.getByText('商談の記録').closest('tr')!);
    expect(table.getByText(/使う工程が/)).toBeTruthy();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('マスを押すと、どの工程から出た印かが分かり、承認などを手で足せる', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: '日報 × 営業：作成' }));
    expect(await screen.findByText('3. 日報にする')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: '作成' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '承認' }));
    const manual = await saved();
    expect(manual.rows).toMatchObject([{ info: '日報', informationTypeId: 'report' }]);
    expect(manual.cells).toMatchObject([{ value: 'A' }]);
    expect(screen.getByRole('button', { name: '日報 × 営業：作成・承認' })).toBeTruthy();
  });

  it('情報と担当は、マスタから選んで足す。もう出ているものは候補に出さない', async () => {
    show();
    await screen.findByText('日報');
    fireEvent.click(screen.getByRole('button', { name: '情報を足す' }));
    const dialog = within(screen.getByRole('dialog', { name: '情報を選ぶ' }));
    expect(dialog.queryByRole('option', { name: /日報/ })).toBeNull();
    fireEvent.click(dialog.getByRole('option', { name: /計画/ }));
    fireEvent.click(screen.getByRole('button', { name: '担当を足す' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '担当を選ぶ' })).getByRole('option', { name: /課長/ }));
    expect(await saved()).toMatchObject({ rows: [{ informationTypeId: 'plan' }], cols: [{ roleId: 'boss' }] });
    fireEvent.click(screen.getByRole('button', { name: '計画を表から外す' }));
    fireEvent.click(screen.getByRole('button', { name: '課長を表から外す' }));
    await waitFor(() => expect(api.save.mock.lastCall![1]).toEqual(none), { timeout: 2000 });
    expect(screen.queryByRole('button', { name: '日報を表から外す' })).toBeNull();
  });

  it('マスタに無い名前だけの行は、マスタの項目とつなげる', async () => {
    show({ ...none, rows: [{ id: 'r', info: '計画メモ', informationTypeId: null, order: 0 }] });
    await pick('マスタの項目', /計画/, (await screen.findByText('計画メモ')).closest('tr')!);
    expect((await saved()).rows).toMatchObject([{ id: 'r', info: '計画', informationTypeId: 'plan' }]);
  });

  it('読み込めなかったら、足すことも保存することもさせず、もう一度読める', async () => {
    show(none, true, new Error('500'));
    fireEvent.click(await screen.findByRole('button', { name: 'もう一度読み込む' }));
    expect(screen.queryByRole('button', { name: '情報を足す' })).toBeNull();
  });

  it('閲覧だけの人には、足す・外すを出さない。印の元は見られる', async () => {
    show(none, false);
    fireEvent.click(await screen.findByRole('button', { name: '日報 × 営業：作成' }));
    expect(await screen.findByText('3. 日報にする')).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '情報を足す' })).toBeNull();
  });
});
