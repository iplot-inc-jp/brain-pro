'use client';

// 図の右下に置く、拡大・縮小・全体表示・全画面のバー。どの図でも同じ場所・同じ操作にする。

import { useEffect, useRef } from 'react';
import { Panel, useReactFlow, useStoreApi, useViewport, type FitViewOptions } from '@xyflow/react';
import { Maximize2, Minimize2, Minus, Plus, Scan } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { isEditableTarget } from '@/components/flow-editor/flow-edit-helpers';
import { cn } from '@/lib/utils';
import { FIT_MAX_ZOOM, MAX_ZOOM, MIN_ZOOM, clampZoom, nextZoom } from './view-zoom';

export interface FullScreenState { on: boolean; toggle: () => void }

const button =
  'flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-md text-gray-700 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-40';

export function ZoomBar({
  zoom, onZoom, onFit, onFitWidth, fullScreen, className,
}: {
  zoom: number;
  /** 見えている範囲の真ん中を動かさずに、この倍率にする */
  onZoom: (zoom: number) => void;
  onFit: () => void;
  /** 縦に長い図を、横幅いっぱいに出して上から読む */
  onFitWidth?: () => void;
  fullScreen?: FullScreenState;
  className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const actions = useRef<Record<string, () => void>>({});
  actions.current = {
    '+': () => onZoom(nextZoom(zoom, 1)),
    '=': () => onZoom(nextZoom(zoom, 1)),
    '-': () => onZoom(nextZoom(zoom, -1)),
    '0': onFit,
    ...(fullScreen ? { f: fullScreen.toggle } : {}),
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.defaultPrevented || isEditableTarget(e.target)) return;
      const run = actions.current[e.key.toLowerCase()];
      // 別のタブに隠れている図・モーダルの下の図は動かさない
      if (!run || !root.current?.getClientRects().length || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const percent = Math.round(zoom * 100);
  return (
    <div
      ref={root}
      role="group"
      aria-label="図の表示倍率"
      title="⌘（Ctrl）を押しながらのスクロールでも拡大できます"
      className={cn('pointer-events-auto flex shrink-0 items-center rounded-lg border border-gray-200 bg-white p-0.5 shadow-md print:hidden', className)}
    >
      <button type="button" aria-label="縮小" title="縮小（−）" disabled={zoom <= MIN_ZOOM} onClick={() => onZoom(nextZoom(zoom, -1))} className={cn(button, 'w-9')}>
        <Minus className="h-4 w-4" />
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`倍率 ${percent}%`} title="倍率を選択" className={cn(button, 'w-14 text-sm tabular-nums')}>{percent}%</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="min-w-[7rem] bg-white">
          {onFitWidth && <DropdownMenuItem onSelect={onFitWidth} className="justify-center">横幅に合わせる</DropdownMenuItem>}
          {[0.5, 0.75, 1, 1.5, 2, 3].map((z) => (
            <DropdownMenuItem key={z} onSelect={() => onZoom(z)} className="justify-center tabular-nums">{z * 100}%</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" aria-label="拡大" title="拡大（＋）" disabled={zoom >= MAX_ZOOM} onClick={() => onZoom(nextZoom(zoom, 1))} className={cn(button, 'w-9')}>
        <Plus className="h-4 w-4" />
      </button>
      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-gray-200" />
      <button type="button" aria-label="全体表示" title="図の全体を画面に収める（0）" onClick={onFit} className={cn(button, 'gap-1 px-2 text-sm')}>
        <Scan className="h-4 w-4" />
        <span className="hidden sm:inline">全体</span>
      </button>
      {fullScreen && (
        <button
          type="button"
          aria-label={fullScreen.on ? '全画面を終了' : '全画面'}
          title={fullScreen.on ? '全画面を終了（Esc）' : '全画面表示（F）'}
          onClick={fullScreen.toggle}
          className={cn(button, 'gap-1 px-2 text-sm', fullScreen.on && 'bg-blue-50 text-blue-700 hover:bg-blue-100')}
        >
          {fullScreen.on ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          <span className="hidden sm:inline">{fullScreen.on ? '全画面を終了' : '全画面'}</span>
        </button>
      )}
    </div>
  );
}

/** 図のまわりの空き。下は、このバーに重ならない分を空ける。 */
export const FLOW_FIT: FitViewOptions = {
  padding: { top: '24px', right: '24px', bottom: '64px', left: '24px' },
  maxZoom: FIT_MAX_ZOOM,
};

/** React Flow の図に置くバー。ReactFlow の子に入れる。 */
export function FlowZoomBar({ fullScreen, fit = FLOW_FIT }: { fullScreen?: FullScreenState; fit?: FitViewOptions }) {
  const { zoomTo, fitView, getNodes, getNodesBounds, setViewport } = useReactFlow();
  const { zoom } = useViewport();
  const store = useStoreApi();
  const fitWidth = () => {
    const nodes = getNodes().filter((n) => !n.hidden);
    if (nodes.length === 0) return;
    const b = getNodesBounds(nodes);
    const { width } = store.getState();
    const k = Math.min(FIT_MAX_ZOOM, clampZoom((width - 48) / Math.max(b.width, 1)));
    void setViewport({ zoom: k, x: (width - b.width * k) / 2 - b.x * k, y: 24 - b.y * k }, { duration: 200 });
  };
  return (
    <Panel position="bottom-right" className="!m-3">
      <ZoomBar zoom={zoom} onZoom={(z) => void zoomTo(z, { duration: 150 })} onFit={() => void fitView({ ...fit, duration: 200 })} onFitWidth={fitWidth} fullScreen={fullScreen} />
    </Panel>
  );
}
