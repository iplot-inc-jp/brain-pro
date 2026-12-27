import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const definition = vi.hoisted(() => ({ get: vi.fn(), upsert: vi.fn() }));
const step = vi.hoisted(() => ({ update: vi.fn(), setInformation: vi.fn(), setScreens: vi.fn() }));
vi.mock('@/lib/flow-definition', async (orig) => ({
  ...(await orig<typeof import('@/lib/flow-definition')>()),
  flowDefinitionApi: definition,
  flowStepApi: step,
}));
vi.mock('@/lib/flow-attachments', () => ({ flowAttachmentApi: { list: async () => [], fileUrl: (id: string) => id } }));
vi.mock('@/components/masters/IoAttachmentsPanel', () => ({ IoAttachmentsPanel: () => <p>見本のファイル</p> }));

import { ReadOnlyProvider } from '@/components/read-only-context';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import { EMPTY_DEFINITION, type FlowContent } from '@/lib/flow-definition';
import type { InformationType } from '@/lib/dfd';
import { FlowDefinitionView } from './FlowDefinitionView';

const report = { id: 'i-report', name: '日報', category: 'DOCUMENT' as const, fileCount: 0 };
const memo = { id: 'i-memo', name: '商談記録', category: 'INFORMATION' as const, fileCount: 0 };
const sales = { id: 'r-sales', name: '営業', type: 'HUMAN' };
const content: FlowContent = {
  trigger: '商談',
  owners: [{ roleId: 'r-sales', name: '営業' }],
  systems: ['新SFA'],
  inputs: [],
  outputs: [memo, report],
  previousFlows: [],
  nextFlows: [{ flowId: 'f2', name: '設計' }],
  people: ['本社 営業'],
  steps: [
    { nodeId: 'n1', no: 1, label: '録音する', description: 'スマホで録る', type: 'PROCESS', role: sales, inputs: [], outputs: [memo], screens: [{ slug: '/memo', label: 'S-09 メモ' }] },
    { nodeId: 'n2', no: 2, label: '日報にする', description: null, type: 'PROCESS', role: null, inputs: [memo], outputs: [report], screens: [] },
  ],
};
const type = (id: string, name: string, category: InformationType['category']) => ({ id, name, category, attachmentCount: 0 }) as InformationType;

function show(saved: Record<string, unknown> = {}, { canEdit = true, fromFlow = content } = {}) {
  definition.get.mockResolvedValue({ flowId: 'f1', ...EMPTY_DEFINITION, ...saved, fromFlow });
  const props = {
    flowId: 'f1', projectId: 'p1', version: 0,
    informationTypes: [type('i-report', '日報', 'DOCUMENT'), type('i-memo', '商談記録', 'INFORMATION'), type('i-plan', '計画', 'INFORMATION')],
    roles: [{ ...sales, color: '#111' }, { id: 'r-ai', name: '生成AI', type: 'SYSTEM', color: '#222' }],
    lanePositionFor: vi.fn(() => ({ positionX: 5, positionY: 90 })),
    onCreateInformationType: vi.fn(async (name: string) => type('i-new', name, 'INFORMATION')),
    onFlowChanged: vi.fn(),
  };
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <FlowDefinitionView {...props} />
    </ReadOnlyProvider>,
  );
  return props;
}
const rowOf = async (label: string) => (await screen.findByLabelText(`${label}の工程名`)).closest('tr')!;

describe('個別定義', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    definition.upsert.mockImplementation(async (flowId, patch) => ({ flowId, ...EMPTY_DEFINITION, ...patch }));
    Object.values(step).forEach((fn) => fn.mockResolvedValue(undefined));
  });

  it('フロー図の内容を、何も押さなくても出す', async () => {
    show();
    const first = within(await rowOf('録音する'));
    expect(first.getByRole('button', { name: /営業/ })).toBeTruthy();
    expect(first.getByText('商談記録')).toBeTruthy();
    expect(first.getByText('S-09 メモ')).toBeTruthy();
    expect(first.getByDisplayValue('スマホで録る')).toBeTruthy();
    const whole = within(screen.getByRole('region', { name: '業務の全体' }));
    for (const text of ['商談', '営業', '本社 営業', '新SFA', '日報', '設計']) expect(whole.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/取り込む/)).toBeNull();
    expect(definition.upsert).not.toHaveBeenCalled();
  });

  it('帳票は、見本のファイルがあるかを出し、押すとファイルを見て足せる', async () => {
    show();
    const row = within(await rowOf('日報にする'));
    fireEvent.click(row.getByRole('button', { name: '日報（帳票・見本なし）' }));
    expect(within(await screen.findByRole('dialog')).getByText('見本のファイル')).toBeTruthy();
  });

  it('手で書いた文は、図に出ている名前を除いて補足に出す', async () => {
    show({ output: '要求、商談記録、日報', system: '新SFA' });
    expect((await screen.findByLabelText('OUTPUTの補足') as HTMLTextAreaElement).value).toBe('要求');
    expect((screen.getByLabelText('システムの補足') as HTMLTextAreaElement).value).toBe('');
  });

  it('補足に、図と同じ名前を書いても、書いている途中で消えない', async () => {
    show();
    const field = await screen.findByLabelText('OUTPUTの補足') as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: '日報' } });
    expect(field.value).toBe('日報');
    await waitFor(() => expect(definition.upsert).toHaveBeenCalledWith('f1', expect.objectContaining({ output: '日報' })), { timeout: 2000 });
  });

  it('工程名を直すと、フロー図の工程が変わり、図も読み直す', async () => {
    const { onFlowChanged } = show();
    const name = await screen.findByLabelText('録音するの工程名');
    fireEvent.change(name, { target: { value: '商談を録音する' } });
    fireEvent.blur(name);
    await waitFor(() => expect(onFlowChanged).toHaveBeenCalled());
    expect(step.update).toHaveBeenCalledWith('f1', 'n1', { label: '商談を録音する' });
    expect(definition.get).toHaveBeenCalledTimes(2);
  });

  it('担当を変えると、図の中の置き場所も、その担当の段へ動かす', async () => {
    show();
    await pick('担当', /生成AI/, await rowOf('録音する'));
    await waitFor(() => expect(step.update).toHaveBeenCalledWith('f1', 'n1', { roleId: 'r-ai', positionX: 5, positionY: 90 }));
  });

  it('INPUT を選び直しても、OUTPUT はそのまま残す。マスタに無い名前は、マスタに足してからつなぐ', async () => {
    const { onCreateInformationType } = show();
    fireEvent.click(within(await rowOf('日報にする')).getByRole('button', { name: 'INPUTを選ぶ' }));
    const dialog = within(screen.getByRole('dialog', { name: 'INPUTを選ぶ' }));
    fireEvent.click(dialog.getByRole('option', { name: /計画/ }));
    fireEvent.change(dialog.getByPlaceholderText(/検索/), { target: { value: '見込み' } });
    fireEvent.click(dialog.getByRole('option', { name: /「見込み」/ }));
    fireEvent.click(dialog.getByRole('button', { name: /決定/ }));
    await waitFor(() => expect(step.setInformation).toHaveBeenCalledWith('f1', 'n2', [
      { informationTypeId: 'i-memo', direction: 'INPUT', order: 0 },
      { informationTypeId: 'i-plan', direction: 'INPUT', order: 1 },
      { informationTypeId: 'i-new', direction: 'INPUT', order: 2 },
      { informationTypeId: 'i-report', direction: 'OUTPUT', order: 3 },
    ]));
    expect(onCreateInformationType).toHaveBeenCalledWith('見込み');
  });

  it('保存できなかったら、理由を出してもとの値に戻す', async () => {
    show();
    step.update.mockRejectedValue(new Error('工程を保存できませんでした'));
    const name = await screen.findByLabelText('録音するの工程名') as HTMLTextAreaElement;
    fireEvent.change(name, { target: { value: 'x' } });
    fireEvent.blur(name);
    expect(await screen.findByText('工程を保存できませんでした')).toBeTruthy();
    expect((screen.getByLabelText('録音するの工程名') as HTMLTextAreaElement).value).toBe('録音する');
  });

  it('手で書いた手順は、図に工程が無いときと、図に無い手順が残っているときだけ出す', async () => {
    show({ doSteps: ['【営業】録音する', '上長へ電話する'] });
    expect((await screen.findByLabelText('図に無い手順') as HTMLTextAreaElement).value).toBe('上長へ電話する');
  });

  it('図に工程が無ければ、手で書く欄だけになる', async () => {
    show({}, { fromFlow: { ...content, trigger: null, owners: [], systems: [], outputs: [], nextFlows: [], people: [], steps: [] } });
    expect(await screen.findByText(/フロー図に工程がまだありません/)).toBeTruthy();
    expect(screen.getByLabelText('手順')).toBeTruthy();
  });

  it('閲覧だけの人は、直す欄を使えない', async () => {
    show({}, { canEdit: false });
    expect((await screen.findByLabelText('録音するの工程名')).matches(':disabled')).toBe(true);
    expect(() => openPicker('担当', document.body)).toThrow();
  });
});
