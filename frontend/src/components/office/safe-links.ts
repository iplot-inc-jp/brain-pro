import { safeHref } from '@/lib/office/workbook';

/** 資料の中のリンクは別の画面で開き、ウェブとメールのほか（javascript: など）は開かない。 */
export function guardLinks(root: HTMLElement | ShadowRoot): () => void {
  const onClick = (event: Event) => {
    const link = event.composedPath().find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement);
    if (!link) return;
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#')) return;
    event.preventDefault();
    const safe = safeHref(href);
    if (safe) window.open(safe, '_blank', 'noopener,noreferrer');
  };
  root.addEventListener('click', onClick, true);
  root.addEventListener('auxclick', onClick, true);
  return () => {
    root.removeEventListener('click', onClick, true);
    root.removeEventListener('auxclick', onClick, true);
  };
}
