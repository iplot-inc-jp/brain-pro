'use client';

import { useEffect, useRef, useState } from 'react';
import type { OfficeViewProps } from './office-viewer';
import { guardLinks } from './safe-links';

/** ページのまわりの余白と影。docx-preview の既定（濃い灰色）を、画面に合わせる */
const PAGE_CSS = `
  .docx-wrapper { background: transparent !important; padding: 16px !important; align-items: center; }
  .docx-wrapper > section.docx { box-shadow: 0 1px 4px rgb(0 0 0 / .25) !important; margin-bottom: 16px !important; }
`;

/** Word。画面の CSS と混ざらないよう、別の区画（Shadow DOM）の中に描く。 */
export function DocumentView({ bytes, title, zoom, onReady, onError }: OfficeViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  /** 狭い画面では、ページの幅を画面に収めた大きさを 100% とする */
  const [fit, setFit] = useState(1);

  useEffect(() => {
    let live = true;
    const root = host.current!.shadowRoot ?? host.current!.attachShadow({ mode: 'open' });
    const styles = document.createElement('div');
    const body = document.createElement('div');
    const page = document.createElement('style');
    page.textContent = PAGE_CSS;
    root.replaceChildren(styles, page, body);
    const releaseLinks = guardLinks(root);
    void (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        // 文書に埋め込まれた HTML は、画面と同じ権限で動いてしまうので描かない
        await renderAsync(bytes, body, styles, { renderAltChunks: false });
        if (!live) return;
        const pages = Array.from(body.querySelectorAll<HTMLElement>('section.docx'));
        const width = Math.max(0, ...pages.map((p) => p.offsetWidth));
        const room = (scroller.current?.clientWidth ?? 0) - 32;
        if (width > 0 && room > 0) setFit(Math.min(1, room / width));
        onReady();
      } catch (e) {
        if (live) onError(e);
      }
    })();
    return () => {
      live = false;
      releaseLinks();
      root.replaceChildren();
    };
  }, [bytes, onReady, onError]);

  return (
    <div ref={scroller} role="region" aria-label={`${title}の本文`} tabIndex={0} className="h-full overflow-auto">
      <div ref={host} style={{ all: 'initial', display: 'block', minWidth: 'fit-content', zoom: zoom * fit }} />
    </div>
  );
}
