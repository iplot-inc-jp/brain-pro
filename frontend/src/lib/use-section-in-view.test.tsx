import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSectionInView } from './use-section-in-view';

/** 中身が増えて、ページの高さが変わったことにする */
let grow = () => {};
const tops: Record<string, number> = { a: 0, b: 900, c: 1800 };
let scrolled = 0;
function Menu({ ids }: { ids: string[] }) {
  const [current, choose] = useSectionInView(ids);
  return (
    <>
      <output>{current ?? '（なし）'}</output>
      <button onClick={() => choose('c')}>c へ</button>
      {ids.map((id) => <div key={id} id={id} />)}
    </>
  );
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { constructor(find: () => void) { grow = find; } observe() {} disconnect() {} });
  scrolled = 0;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { top: (tops[this.id] ?? 0) - scrolled } as DOMRect;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const scrollTo = (y: number) => {
  scrolled = y;
  fireEvent.scroll(window);
};

it('いま見ている区画を返す。送ると変わる', () => {
  render(<Menu ids={['a', 'b', 'c']} />);
  expect(screen.getByRole('status')).toHaveTextContent('a');
  scrollTo(850);
  expect(screen.getByRole('status')).toHaveTextContent('b');
});

it('選んだ直後は、画面の終わりで上まで送れなくても、選んだ区画のままにする', () => {
  render(<Menu ids={['a', 'b', 'c']} />);
  fireEvent.click(screen.getByRole('button'));
  scrollTo(1000);
  expect(screen.getByRole('status')).toHaveTextContent('c');
  act(() => void vi.advanceTimersByTime(1500));
  scrollTo(900);
  expect(screen.getByRole('status')).toHaveTextContent('b');
});

it('読み込みが終わって区画が出たら、そこから選ぶ', () => {
  const late = document.createElement('div');
  late.id = 'b';
  function Later() {
    return <output>{useSectionInView(['b'])[0] ?? '（なし）'}</output>;
  }
  render(<Later />);
  expect(screen.getByRole('status')).toHaveTextContent('（なし）');
  document.body.append(late);
  act(() => grow());
  expect(screen.getByRole('status')).toHaveTextContent('b');
  late.remove();
});

it('基準の高さを渡せる。横に並んだ区画は、左のほうを選ぶ', () => {
  tops.d = 1800;
  const Low = () => <output>{useSectionInView(['b', 'c', 'd'], 100)[0]}</output>;
  render(<><Low />{['b', 'c', 'd'].map((id) => <div key={id} id={id} />)}</>);
  scrollTo(1650);
  expect(screen.getByRole('status')).toHaveTextContent('b');
  scrollTo(1710);
  expect(screen.getByRole('status')).toHaveTextContent('c');
});

it('区画が無いページでは、何も選ばない', () => {
  render(<Menu ids={[]} />);
  expect(screen.getByRole('status')).toHaveTextContent('（なし）');
});
