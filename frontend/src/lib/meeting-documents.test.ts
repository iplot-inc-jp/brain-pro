import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmDeleteMeeting } from './meeting-documents';

function setup(res: { ok: boolean; docs?: number }) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: res.ok, json: async () => Array.from({ length: res.docs ?? 0 }, () => ({})) })),
  );
  const confirm = vi.fn((_message: string) => true);
  vi.stubGlobal('confirm', confirm);
  return confirm;
}

describe('confirmDeleteMeeting', () => {
  afterEach(() => vi.unstubAllGlobals());
  const meeting = { id: 'm1', name: '週次定例' };

  it('一緒に消える会議別ドキュメントの件数を伝える', async () => {
    const confirm = setup({ ok: true, docs: 3 });
    expect(await confirmDeleteMeeting('p1', meeting)).toBe(true);
    expect(confirm.mock.calls[0][0]).toBe(
      '会議体「週次定例」を削除しますか？\nこの会議体の会議別ドキュメント 3 件も一緒に削除されます。',
    );
  });

  it('ドキュメントがなければ触れない', async () => {
    const confirm = setup({ ok: true, docs: 0 });
    await confirmDeleteMeeting('p1', { id: 'm1', name: '' });
    expect(confirm.mock.calls[0][0]).toBe('会議体「（無題）」を削除しますか？');
  });

  it('件数を取得できないときも、一緒に消えることは伝える', async () => {
    const confirm = setup({ ok: false });
    await confirmDeleteMeeting('p1', meeting);
    expect(confirm.mock.calls[0][0]).toBe(
      '会議体「週次定例」を削除しますか？\nこの会議体の会議別ドキュメントもあれば一緒に削除されます。',
    );
  });
});
