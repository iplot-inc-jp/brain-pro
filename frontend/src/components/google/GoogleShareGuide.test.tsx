import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GoogleShareGuide } from './GoogleShareGuide';

const serve = (accounts: unknown[], ok = true) =>
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => ({ accounts }) })));
const writeText = vi.fn(async () => undefined);

beforeEach(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  writeText.mockClear();
});

describe('GoogleShareGuide', () => {
  it('招待するサービスアカウントと手順を出し、アドレスをコピーできる', async () => {
    serve([
      { kind: 'CONNECTED_ACCOUNT', email: 'user@example.com' },
      { kind: 'SERVICE_ACCOUNT', email: 'reader@example.iam.gserviceaccount.com' },
    ]);
    render(<GoogleShareGuide projectId="p1" />);

    expect(await screen.findByText('reader@example.iam.gserviceaccount.com')).toBeTruthy();
    expect(screen.getByText(/閲覧者/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /コピー/ }));
    expect(writeText).toHaveBeenCalledWith('reader@example.iam.gserviceaccount.com');
    expect(await screen.findByText('コピーしました')).toBeTruthy();
  });

  it('招待できるアカウントが無いときは、使えるようにする方法を出す', async () => {
    serve([]);
    render(<GoogleShareGuide projectId="p1" />);
    const link = await screen.findByRole('link', { name: 'Google連携を設定する' });
    expect(link.getAttribute('href')).toBe('/dashboard/projects/p1/integrations#google');
    expect(screen.queryByRole('button', { name: /コピー/ })).toBeNull();
  });

  it('取得に失敗したときは何も出さず、会議の画面を邪魔しない', async () => {
    serve([], false);
    const { container } = render(<GoogleShareGuide projectId="p1" />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await waitFor(() => expect(container.textContent).toBe(''));
  });
});
