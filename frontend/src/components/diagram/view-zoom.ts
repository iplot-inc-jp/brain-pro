// 図の拡大・縮小の計算。どの図でも同じ倍率・同じ操作にそろえる。

import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';

export interface View { x: number; y: number; k: number }

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 3;
/** 全体表示で、小さな図を大きくしすぎない上限。 */
export const FIT_MAX_ZOOM = 1.25;
const STEPS = [0.05, 0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3];

export const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** 1段大きい（小さい）きりのよい倍率。 */
export function nextZoom(k: number, dir: 1 | -1): number {
  const near = 0.01; // 倍率の細かい端数で、同じ段に止まらないように
  return dir > 0
    ? STEPS.find((s) => s > k + near) ?? MAX_ZOOM
    : [...STEPS].reverse().find((s) => s < k - near) ?? MIN_ZOOM;
}

/** 画面の点 (px, py) を動かさずに倍率を変える。 */
export function zoomAt(v: View, zoom: number, px: number, py: number): View {
  const k = clampZoom(zoom);
  return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
}

/** 2本指スクロールで移動、ピンチ・⌘/Ctrl＋スクロールで拡大（業務フローなどの図と同じ操作）。 */
export function useWheelView(ref: RefObject<Element>, setView: Dispatch<SetStateAction<View>>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // React の onWheel では画面のスクロールを止められないので、直接受ける
    const onWheel = (event: Event) => {
      const e = event as WheelEvent;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        setView((v) => zoomAt(v, v.k * Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top));
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref, setView]);
}
