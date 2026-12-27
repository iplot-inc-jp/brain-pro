'use client';

/** Office の資料（PowerPoint・Word・Excel・CSV）を、その場で読む。ファイルは外のサービスに送らず、ブラウザの中だけで描く。 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import type { OfficeKind } from '@/lib/office/office-kind';
import { DocumentView } from './document-view';
import { SheetsView } from './sheets-view';
import { SlidesView } from './slides-view';

export interface OfficeFile {
  bytes: ArrayBuffer;
  kind: OfficeKind;
}
/** 種類ごとの表示が受け取るもの */
export interface OfficeViewProps {
  bytes: ArrayBuffer;
  title: string;
  /** 初めに開くシートの名前（Excel のとき） */
  sheet?: string;
  /** 1 = 100% */
  zoom: number;
  onReady: () => void;
  onError: (error: unknown) => void;
  /** 上の帯の左に出すもの（スライドの番号など） */
  onTools: (tools: ReactNode) => void;
}

const VIEWS = { slides: SlidesView, document: DocumentView, sheet: SheetsView };
const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const BUTTON = 'rounded p-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-40';

/** パスワードを付けた資料と 2003 年までの形式は、中身が zip ではなく、決まった4バイトで始まる。 */
const isLocked = (bytes: ArrayBuffer) =>
  [0xd0, 0xcf, 0x11, 0xe0].every((byte, i) => new Uint8Array(bytes.slice(0, 4))[i] === byte);

export function OfficeViewer({ title, load, sheet }: { title: string; load: () => Promise<OfficeFile>; sheet?: string }) {
  const [file, setFile] = useState<OfficeFile | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [tools, setTools] = useState<ReactNode>(null);
  const [attempt, setAttempt] = useState(0);
  const area = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setFile(null);
    setReady(false);
    setError(null);
    setTools(null);
    load().then(
      (next) => {
        if (!live) return;
        if (isLocked(next.bytes)) setError('パスワードが付いているか、古い形式の資料です。ダウンロードして開いてください。');
        else setFile(next);
      },
      (e) => live && setError(e instanceof Error ? e.message : 'ファイルを開けませんでした。'),
    );
    return () => {
      live = false;
    };
  }, [load, attempt]);

  const onReady = useCallback(() => setReady(true), []);
  const onError = useCallback((e: unknown) => {
    console.error('資料を表示できませんでした', e);
    setError('この資料は、ここには表示できませんでした。ダウンロードして開いてください。');
  }, []);

  // トラックパッドのつまむ操作と、Ctrl（⌘）＋ホイールで大きさを変える
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom((z) => Math.min(3, Math.max(0.25, Math.round(z * Math.exp(-e.deltaY * 0.005) * 100) / 100)));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const smaller = [...ZOOMS].reverse().find((z) => z < zoom);
  const larger = ZOOMS.find((z) => z > zoom);
  const View = file && VIEWS[file.kind];

  return (
    <div className="flex h-full min-h-0 flex-col bg-gray-100">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-1 text-sm text-gray-700">
        {tools}
        <div className="ml-auto flex items-center">
          <button type="button" aria-label="縮小" title="縮小" className={BUTTON} disabled={!smaller} onClick={() => setZoom(smaller!)}>
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={`100% に戻す（いま ${Math.round(zoom * 100)}%）`}
            title="100% に戻す"
            className="w-12 rounded py-1 text-center text-xs tabular-nums hover:bg-gray-100"
            onClick={() => setZoom(1)}
          >
            {`${Math.round(zoom * 100)}%`}
          </button>
          <button type="button" aria-label="拡大" title="拡大" className={BUTTON} disabled={!larger} onClick={() => setZoom(larger!)}>
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div ref={area} className="relative min-h-0 flex-1">
        {error ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-gray-700">
            <p className="max-w-lg whitespace-pre-wrap">{error}</p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 font-medium hover:bg-gray-50"
            >
              もう一度開く
            </button>
          </div>
        ) : (
          <>
            {!ready && (
              <p role="status" className="absolute inset-0 z-20 flex items-center justify-center gap-2 bg-gray-100 text-sm text-gray-600">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                開いています
              </p>
            )}
            {View && <View bytes={file.bytes} title={title} sheet={sheet} zoom={zoom} onReady={onReady} onError={onError} onTools={setTools} />}
          </>
        )}
      </div>
    </div>
  );
}
