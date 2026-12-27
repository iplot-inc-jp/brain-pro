import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
const api = vi.hoisted(() => ({ listByProject: vi.fn(), upsert: vi.fn() }));
vi.mock('@/lib/flow-definition', async (orig) => ({ ...(await orig<typeof import('@/lib/flow-definition')>()), flowDefinitionApi: api }));

import { EMPTY_DEFINITION, type FlowContent, type FlowDefinitionRow } from '@/lib/flow-definition';
import BusinessDefinitionPage from './page';

const information = (id: string, name: string) => ({ id, name, category: 'DOCUMENT' as const, fileCount: 0 });
const none: FlowContent = { trigger: null, owners: [], systems: [], inputs: [], outputs: [], previousFlows: [], nextFlows: [], people: [], steps: [] };
const step = (no: number, label: string) => ({ nodeId: `n${no}`, no, label, description: null, type: 'PROCESS', role: null, inputs: [], outputs: [], screens: [] });
const row = (flowId: string, flowName: string, over: Partial<FlowDefinitionRow>, saved = {}): FlowDefinitionRow => ({
  flowId, flowName, kind: 'TOBE', parentId: null, depth: 0, fromFlow: none, definition: { flowId, ...EMPTY_DEFINITION, ...saved }, ...over,
});

describe('業務定義シート', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.upsert.mockResolvedValue({});
    api.listByProject.mockResolvedValue([
      row('f1', '商談', {
        fromFlow: { ...none, owners: [{ roleId: 'r', name: '営業' }], systems: ['新SFA'], inputs: [information('a', '訪問記録')], outputs: [information('b', '日報')], steps: [step(1, '録音する'), step(2, '日報にする')] },
      }, { purpose: '商談を残す', output: '日報、要求', system: '新SFA' }),
      row('f2', '図の無い業務', {}, { owner: '経理', input: '請求書', doSteps: ['確かめる', '支払う'] }),
    ]);
  });
  const rowOf = async (name: string) => within((await screen.findByRole('link', { name: new RegExp(name) })).closest('tr')!);

  it('担当・INPUT・手順・OUTPUT・システムを、フロー図から出す。手で書いた文は、重ならない分だけ補足に出す', async () => {
    render(<BusinessDefinitionPage />);
    const flow = await rowOf('商談');
    for (const text of ['営業', '訪問記録', '録音する → 日報にする', '日報', '新SFA']) expect(flow.getByText(text)).toBeTruthy();
    expect(flow.getByText('補足：要求')).toBeTruthy();
    expect(flow.queryByText(/補足：新SFA/)).toBeNull();
  });

  it('図に工程が無い業務は、手で書いた文をそのまま出す', async () => {
    render(<BusinessDefinitionPage />);
    const flow = await rowOf('図の無い業務');
    for (const text of ['経理', '請求書', '確かめる → 支払う']) expect(flow.getByText(text)).toBeTruthy();
  });

  it('目的と頻度は表で直せる。変えていなければ送らない。ほかは個別定義で直す', async () => {
    render(<BusinessDefinitionPage />);
    const flow = await rowOf('商談');
    const purpose = flow.getByLabelText('目的');
    fireEvent.blur(purpose);
    expect(api.upsert).not.toHaveBeenCalled();
    fireEvent.change(purpose, { target: { value: '要求をそろえる' } });
    fireEvent.blur(purpose);
    await waitFor(() => expect(api.upsert).toHaveBeenCalledWith('f1', { purpose: '要求をそろえる' }));
    expect(flow.getByRole('link', { name: /商談/ }).getAttribute('href')).toBe('/dashboard/projects/p1/flows/f1?tab=definition');
  });
});
