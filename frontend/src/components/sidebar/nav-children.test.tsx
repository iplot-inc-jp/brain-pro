import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Folder } from 'lucide-react';
import type { ProjectNavigationItem } from '@/lib/knowledge-navigation';
import { NavChildren } from './nav-children';

const tops: Record<string, number> = { a: 0, a1: 40, a2: 600, b: 900, b1: 940, b2: 940 };
const places: ProjectNavigationItem = {
  name: '目的', href: '/p', icon: Folder,
  children: [
    { name: '区画A', hash: 'a', children: [{ name: '項目1', hash: 'a1' }, { name: '項目2', hash: 'a2' }] },
    { name: '区画B', hash: 'b', children: [{ name: '左', hash: 'b1' }, { name: '右', hash: 'b2' }] },
    { name: '区画C', hash: 'c' },
  ],
};
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { top: tops[this.id] ?? 5000 } as DOMRect;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const show = (item = places, over = {}) =>
  render(
    <>
      <NavChildren item={item} isActive currentTab={null} onNavigate={() => {}} {...over} />
      {['a', 'a1', 'a2', 'b', 'b1', 'b2', 'c'].map((id) => <div key={id} id={id} />)}
    </>,
  );
const current = () => screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current')).map((link) => link.textContent);

it('見ている区画だけ、中の項目まで開く。見ている項目にも印を付ける', () => {
  show();
  expect(screen.getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['区画A', '/p#a'], ['項目1', '/p#a1'], ['項目2', '/p#a2'], ['区画B', '/p#b'], ['区画C', '/p#c'],
  ]);
  expect(current()).toEqual(['区画A', '項目1']);
});

it('ほかの区画も、▼ で開閉できる。中の項目が無い区画には出さない', async () => {
  show();
  await userEvent.click(screen.getByRole('button', { name: '区画Bを展開' }));
  expect(screen.getByRole('link', { name: '左' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '区画Aを折りたたむ' }));
  expect(screen.queryByRole('link', { name: '項目1' })).toBeNull();
  expect(screen.queryByRole('button', { name: /区画C/ })).toBeNull();
});

it('項目を選ぶと、その項目と区画に印が付く', async () => {
  const onNavigate = vi.fn();
  show(places, { onNavigate });
  await userEvent.click(screen.getByRole('button', { name: '区画Bを展開' }));
  await userEvent.click(screen.getByRole('link', { name: '右' }));
  expect(onNavigate).toHaveBeenCalled();
  expect(current()).toEqual(['区画B', '右']);
});

it('ページ内のタブは、これまでどおり。はじめは先頭のタブに印を付ける', () => {
  const tabs = { ...places, children: [{ name: 'ノード', tab: 'nodes' }, { name: '文書', tab: 'documents' }] };
  const { unmount } = show(tabs);
  expect(within(document.body).getByRole('link', { name: '文書' })).toHaveAttribute('href', '/p?tab=documents');
  expect(current()).toEqual(['ノード']);
  unmount();
  show(tabs, { currentTab: 'documents' });
  expect(current()).toEqual(['文書']);
});
