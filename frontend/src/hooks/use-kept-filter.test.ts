import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useKeptFilter } from './use-kept-filter';

const item = (id: string, open: boolean) => ({ id, open });

it('絞り込みは、選び直したときに当て直す。見えていた行と足した行は、直して外れても残す', () => {
  const { result, rerender } = renderHook(({ items, key }) => useKeptFilter(items, (i) => key === 'すべて' || i.open, key), {
    initialProps: { items: [item('a', true), item('b', false), item('c', true)], key: '対象だけ' },
  });
  const ids = () => result.current.map((i) => i.id);
  expect(ids()).toEqual(['a', 'c']);
  rerender({ items: [item('a', false), item('b', false), item('c', true), item('new', false)], key: '対象だけ' });
  expect(ids()).toEqual(['a', 'c', 'new']);
  rerender({ items: [item('a', false), item('b', false), item('c', true), item('new', false)], key: 'すべて' });
  expect(ids()).toEqual(['a', 'b', 'c', 'new']);
  rerender({ items: [item('a', false), item('b', false), item('c', true), item('new', false)], key: '対象だけ' });
  expect(ids()).toEqual(['c']);
});
