import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ get: vi.fn(), upsert: vi.fn() }));
vi.mock('@/lib/flow-definition', async (orig) => ({
  ...(await orig<typeof import('@/lib/flow-definition')>()),
  flowDefinitionApi: api,
}));

import { EMPTY_DEFINITION, type FlowContent } from '@/lib/flow-definition';
import { useDefinitionDraft } from './use-definition-draft';

const NOTHING: FlowContent = {
  trigger: null, owners: [], systems: [], inputs: [], outputs: [], previousFlows: [], nextFlows: [], people: [], steps: [],
};

async function setup({ canEdit = true } = {}, saved: Record<string, unknown> = {}) {
  api.get.mockResolvedValue({ flowId: 'f1', ...EMPTY_DEFINITION, ...saved, fromFlow: NOTHING });
  const onLeaveError = vi.fn();
  const hook = renderHook(({ version }) => useDefinitionDraft({ flowId: 'f1', version, canEdit, onLeaveError }), {
    initialProps: { version: 0 },
  });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  return { ...hook, onLeaveError };
}
const wait = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

describe('useDefinitionDraft', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.get.mockReset();
    api.upsert.mockReset();
    // サーバは空の手順を落とした定義を返す
    api.upsert.mockImplementation(async (flowId, patch) => ({
      flowId,
      ...EMPTY_DEFINITION,
      ...patch,
    }));
  });
  afterEach(() => vi.useRealTimers());

  it('追加した空の手順は、自動保存されても画面から消えない', async () => {
    const { result } = await setup({}, { doSteps: ['受注を確認'] });
    act(() => result.current.setSteps(['受注を確認', '']));
    await wait(800);
    expect(api.upsert).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ doSteps: ['受注を確認'] }),
    );
    expect(result.current.def?.doSteps).toEqual(['受注を確認', '']);
  });

  it('保存の応答待ちの間に入力した内容を上書きせず、続けて保存する', async () => {
    let finish!: () => void;
    api.upsert.mockImplementationOnce(
      (flowId, patch) =>
        new Promise((r) => {
          finish = () => r({ flowId, ...EMPTY_DEFINITION, ...patch });
        }),
    );
    const { result } = await setup();
    act(() => result.current.setField('purpose', '在庫'));
    await wait(800);
    act(() => result.current.setField('purpose', '在庫を切らさない'));
    await act(async () => finish());
    expect(result.current.def?.purpose).toBe('在庫を切らさない');
    expect(result.current.savedAt).toBeNull();

    await wait(800);
    expect(api.upsert).toHaveBeenLastCalledWith(
      'f1',
      expect.objectContaining({ purpose: '在庫を切らさない' }),
    );
    expect(result.current.savedAt).not.toBeNull();
  });

  it('入力してすぐ離れても保存する', async () => {
    const { result, unmount } = await setup();
    act(() => result.current.setField('owner', '購買部'));
    unmount();
    await wait(0);
    expect(api.upsert).toHaveBeenCalledTimes(1);
    expect(api.upsert).toHaveBeenCalledWith('f1', expect.objectContaining({ owner: '購買部' }));
  });

  it('保存済みなら離れるときに送り直さない', async () => {
    const { result, unmount } = await setup();
    act(() => result.current.setField('owner', '購買部'));
    await wait(800);
    unmount();
    await wait(0);
    expect(api.upsert).toHaveBeenCalledTimes(1);
  });

  it('離れるときの保存に失敗したら知らせる', async () => {
    const { result, unmount, onLeaveError } = await setup();
    api.upsert.mockRejectedValueOnce(new Error('offline'));
    act(() => result.current.setField('owner', '購買部'));
    unmount();
    await wait(0);
    expect(onLeaveError).toHaveBeenCalledTimes(1);
  });

  it('保存に失敗したら、次に編集するまで自動では送り直さない', async () => {
    api.upsert.mockRejectedValueOnce(new Error('業務定義の保存に失敗しました'));
    const { result } = await setup();
    act(() => result.current.setField('owner', '購買部'));
    await wait(800);
    expect(result.current.saveError).toBe('業務定義の保存に失敗しました');
    await wait(5000);
    expect(api.upsert).toHaveBeenCalledTimes(1);
  });

  it('閲覧のみの利用者からは、何があっても送らない', async () => {
    const { result, unmount } = await setup({ canEdit: false });
    act(() => result.current.setField('owner', 'x'));
    await act(async () => result.current.save());
    await wait(800);
    unmount();
    await wait(0);
    expect(api.upsert).not.toHaveBeenCalled();
  });

  it('工程を直したあとは、図から分かる分だけを読み直す（書いている途中の文は変えない）', async () => {
    const { result } = await setup({}, { purpose: 'もとの目的' });
    act(() => result.current.setField('purpose', '書いている途中'));
    api.get.mockResolvedValue({ flowId: 'f1', ...EMPTY_DEFINITION, purpose: 'もとの目的', fromFlow: { ...NOTHING, trigger: '商談' } });
    await act(async () => result.current.reloadContent());
    expect(result.current.content?.trigger).toBe('商談');
    expect(result.current.def?.purpose).toBe('書いている途中');
  });

  it('操作を戻したあとは、読み込み中に戻さずに、文も読み直す', async () => {
    const { result, rerender } = await setup({}, { purpose: '直したあと' });
    api.get.mockResolvedValue({ flowId: 'f1', ...EMPTY_DEFINITION, purpose: '直す前', fromFlow: NOTHING });
    rerender({ version: 1 });
    expect(result.current.def?.purpose).toBe('直したあと');
    await wait(0);
    expect(result.current.def?.purpose).toBe('直す前');
  });
});
