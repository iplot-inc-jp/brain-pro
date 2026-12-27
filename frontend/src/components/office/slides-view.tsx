'use client';

import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PptxViewer } from '@aiden0z/pptx-renderer';
import type { OfficeViewProps } from './office-viewer';
import { guardLinks } from './safe-links';

/** PowerPoint。全部のスライドを縦に並べる。 */
export function SlidesView({ bytes, title, zoom, onReady, onError, onTools }: OfficeViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const viewer = useRef<PptxViewer | null>(null);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  useEffect(() => {
    const el = stage.current!;
    const abort = new AbortController();
    const releaseLinks = guardLinks(el);
    const showTools = (index: number) => {
      const count = viewer.current?.slideCount ?? 0;
      const go = (to: number) => void viewer.current?.goToSlide(to, { behavior: 'smooth', block: 'start' });
      const button = 'rounded p-1.5 text-gray-600 hover:bg-gray-100 disabled:opacity-40';
      onTools(
        <span className="flex items-center gap-1">
          <button type="button" aria-label="前のスライド" title="前のスライド" className={button} disabled={index <= 0} onClick={() => go(index - 1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span className="tabular-nums">
            {index + 1} / {count}枚
          </span>
          <button type="button" aria-label="次のスライド" title="次のスライド" className={button} disabled={index >= count - 1} onClick={() => go(index + 1)}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </span>,
      );
    };
    void (async () => {
      try {
        const { PptxViewer: Viewer, RECOMMENDED_ZIP_LIMITS } = await import('@aiden0z/pptx-renderer');
        if (abort.signal.aborted) return;
        const opened = await Viewer.open(bytes, el, {
          scrollContainer: scroller.current!,
          zoomPercent: zoomNow.current * 100,
          zipLimits: RECOMMENDED_ZIP_LIMITS,
          pdfjs: false,
          lazyMedia: true,
          lazySlides: true,
          listOptions: { windowed: true, initialSlides: 3 },
          signal: abort.signal,
          onSlideChange: (index) => viewer.current && showTools(index),
        });
        if (abort.signal.aborted) return opened.destroy();
        viewer.current = opened;
        showTools(0);
        onReady();
      } catch (e) {
        if (!abort.signal.aborted) onError(e);
      }
    })();
    return () => {
      abort.abort();
      releaseLinks();
      viewer.current?.destroy();
      viewer.current = null;
      onTools(null);
    };
  }, [bytes, onReady, onError, onTools]);

  useEffect(() => {
    void viewer.current?.setZoom(zoom * 100);
  }, [zoom]);

  return (
    <div ref={scroller} role="region" aria-label={`${title}のスライド`} tabIndex={0} className="h-full overflow-auto p-3 sm:p-4">
      <div ref={stage} className="mx-auto max-w-[1600px]" />
    </div>
  );
}
