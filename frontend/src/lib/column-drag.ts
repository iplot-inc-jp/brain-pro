import { flushSync } from 'react-dom';

/** 枠の端からこの距離に入ると、表を横へ流し続ける。 */
const EDGE = 32;
const MAX_STEP = 18;

function scrollerOf(el: Element): Element {
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (['auto', 'scroll'].includes(getComputedStyle(at).overflowX)) return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * 列の境目のドラッグ。離すまで、いまの幅を onWidth に伝える。
 * 動かしている間に横へスクロールしたら（端まで引いて流れたときも、指で送ったときも）、その分も幅に足す。
 */
export function dragColumn({
  within,
  startX,
  from,
  min,
  onWidth,
  onEnd,
}: {
  /** 幅を変える表 */
  within: Element;
  startX: number;
  from: number;
  min: number;
  onWidth: (width: number) => void;
  /** 離したとき。幅が変わらなかったときも呼ぶ */
  onEnd: (width: number) => void;
}): void {
  const scroller = scrollerOf(within);
  let x = startX;
  let scrolled = 0;
  let at = scroller.scrollLeft;
  let width = from;
  let frame = 0;

  const apply = () => {
    const next = Math.max(min, Math.round(from + x - startX + scrolled));
    if (next === width) return;
    width = next;
    flushSync(() => onWidth(width));
    // 表が短くなると、ブラウザがスクロールの位置を詰める。人が送ったのではないので、幅には足さない
    at = scroller.scrollLeft;
  };
  const onScroll = () => {
    const moved = scroller.scrollLeft - at;
    if (moved === 0) return;
    at = scroller.scrollLeft;
    scrolled += moved;
    apply();
  };
  const tick = () => {
    frame = requestAnimationFrame(tick);
    const box = scroller === document.scrollingElement ? { left: 0, right: window.innerWidth } : scroller.getBoundingClientRect();
    const beyond = Math.max(0, x - (box.right - EDGE)) - Math.max(0, box.left + EDGE - x);
    const step = Math.sign(beyond) * Math.min(MAX_STEP, Math.ceil(Math.abs(beyond) / 2));
    if (step > 0) {
      // 先に広げてから流す。広げないと、流す先が無いことがある
      scrolled += step;
      apply();
      scroller.scrollLeft = at + step;
      at = scroller.scrollLeft;
    } else if (step < 0) {
      scroller.scrollLeft = at + step;
      onScroll();
    }
  };
  const onMove = (e: PointerEvent) => {
    x = e.clientX;
    apply();
    if (frame === 0 && Math.abs(x - startX) > 2) frame = requestAnimationFrame(tick);
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', stop);
    window.removeEventListener('pointercancel', stop);
    window.removeEventListener('scroll', onScroll, { capture: true });
    document.body.style.removeProperty('cursor');
    onEnd(width);
    if (width === from) return;
    // つかんだまま離した所のボタン（並べ替え）を押したことにしない
    const swallow = (e: MouseEvent) => e.stopPropagation();
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
  };
  document.body.style.cursor = 'col-resize';
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
  window.addEventListener('scroll', onScroll, { capture: true });
}
