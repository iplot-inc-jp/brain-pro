import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pageScreenshotApi } from '@/lib/page-screenshots';
import type { NodeScreen } from './flow-types';
import { NodeScreenBadge, NodeScreensSection, type NodeScreenInput } from './NodeScreens';

vi.mock('@/lib/page-screenshots', async (original) => ({
  ...((await original()) as object),
  pageScreenshotApi: { list: vi.fn() },
}));

const linked = (slug: string, patch: Partial<NodeScreen> = {}): NodeScreen => ({
  id: slug, order: 0, slug, label: null, imageUrl: null, figmaUrl: null, hasScreenshot: false, images: [], ...patch,
});

describe('NodeScreenBadge（工程の中に出る画面名）', () => {
  it('つかんで工程を動かせる（工程の中央に出るので、ここで動かせないと真ん中をつかめない）', () => {
    render(<NodeScreenBadge screens={[linked('S-21', { label: '概算見積' })]} />);
    expect(screen.getAllByText(/概算見積/)[0].closest('.nodrag')).toBeNull();
  });
});

describe('NodeScreensSection（工程に画面をつなぐ）', () => {
  beforeEach(() => {
    vi.mocked(pageScreenshotApi.list).mockResolvedValue({
      connected: false,
      repoFullName: null,
      branch: null,
      usedIn: [],
      items: [{ id: 'a', slug: '/orders', caption: '一覧', source: 'UPLOAD', blobUrl: 'https://blob/a.png', linkUrl: null }],
      screens: [
        { id: 'x1', code: 'S-01', name: '注文一覧', slug: '/orders', images: [{ id: 'i1', url: 'https://blob/i1.png', title: 'S-01 注文一覧' }] },
        { id: 'x2', code: 'S-02', name: '注文の登録', slug: '/orders/new', images: [] },
        { id: 'x3', code: 'S-03', name: '注文の取消', slug: '/orders/new', images: [] },
      ],
    } as never);
  });

  function Host({ onSave }: { onSave: (next: NodeScreenInput[]) => Promise<void> }) {
    const [screens, setScreens] = useState<NodeScreen[]>([]);
    return (
      <NodeScreensSection
        projectId="p1"
        screens={screens}
        onSave={async (next) => {
          await onSave(next);
          setScreens(next.map((s) => linked(s.slug, { label: s.label ?? null })));
        }}
      />
    );
  }
  const open = async () => {
    fireEvent.click(screen.getByRole('button', { name: /画面を紐付け/ }));
    return screen.findByRole('checkbox', { name: /S-01 注文一覧/ });
  };

  it('画面一覧の画面も候補に出し、続けて何枚でも選べる', async () => {
    let finish = () => {};
    const onSave = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<Host onSave={onSave} />);
    const first = await open();
    expect(first).toHaveAccessibleName(/\/orders.*2枚/);
    fireEvent.click(first);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    // 保存を待たずに次を選べる
    fireEvent.click(screen.getByRole('checkbox', { name: /S-02 注文の登録/ }));
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2);
    await act(async () => finish());
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith([
      { slug: '/orders', label: 'S-01 注文一覧' },
      { slug: '/orders/new', label: 'S-02 注文の登録' },
    ]);
    await act(async () => finish());
    // もう一度押すと外れる
    fireEvent.click(screen.getByRole('checkbox', { name: /S-01 注文一覧/ }));
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith([{ slug: '/orders/new', label: 'S-02 注文の登録' }]));
  });

  it('同じ URL の画面を ID で探して選ぶと、その画面の名前でつながる', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<Host onSave={onSave} />);
    await open();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 's-03' } });
    fireEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ slug: '/orders/new', label: 'S-03 注文の取消' }]));
  });

  it('候補に無い URL も入力してつなげる', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<Host onSave={onSave} />);
    await open();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'stock' } });
    fireEvent.click(screen.getByRole('button', { name: /\/stock を紐付け/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ slug: '/stock', label: null }]));
  });

  it('つないだ画面の画像を押すと、全画面で見られる', () => {
    render(
      <NodeScreensSection
        projectId="p1"
        screens={[
          linked('/a', { images: [{ id: '1', url: 'https://blob/1.png', title: '一覧', source: 'SHOT' }] }),
          linked('/b', { images: [{ id: '2', url: 'https://blob/2.png', title: '登録', source: 'SHOT' }] }),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '/b の画像を全画面で表示' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('登録');
    expect(screen.getByRole('dialog')).toHaveTextContent('2 / 2');
  });
});
