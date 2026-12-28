'use client';

/**
 * ログインした人だけが開けるファイルの、画像・動画・枠・リンク。
 *
 * 渡すのは、券の付いていない場所（attachmentFileUrl や、API が返した /api/…/file）。よその URL はそのまま使う。
 * 図の中や一覧の繰り返しの中でも使えるよう、部品にしている。
 */
import { useRef, useState, useSyncExternalStore, type ComponentProps, type MouseEvent } from 'react';
import { currentTicket, ensureTicket, needsTicket, subscribeTicket, ticketRejected, withTicket } from '@/lib/file-url';

const noop = () => () => {};

/** 今の券。ファイルの URL でなければ、券を取りに行かない。 */
const useTicket = (url: string | null | undefined) => {
  const needed = needsTicket(url);
  return useSyncExternalStore(needed ? subscribeTicket : noop, () => (needed ? currentTicket() : null), () => undefined);
};

/**
 * 画像・動画・枠に入れる URL。券が届くまでは undefined。
 * 一度決めたら、開けなくなるまで変えない（券を取り直すたびに読み込み直すと、動画や PDF が最初に戻る）。
 */
export function useFileSrc(url: string | null | undefined): { src: string | undefined; failed: boolean; onError: () => void } {
  const ticket = useTicket(url);
  const [broken, setBroken] = useState<string>();
  const kept = useRef<{ url: typeof url; src?: string }>({ url: undefined });
  if (kept.current.url !== url) kept.current = { url };
  if (url && ticket !== undefined && (!kept.current.src || kept.current.src === broken)) {
    kept.current.src = withTicket(url, ticket);
  }
  const { src } = kept.current;
  return {
    src,
    failed: !!src && src === broken,
    onError: () => {
      setBroken(src);
      if (needsTicket(url)) ticketRejected();
    },
  };
}

export function FileImage({ src: url, onError, ...props }: Omit<ComponentProps<'img'>, 'src'> & { src: string | null | undefined }) {
  const file = useFileSrc(url);
  return (
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    <img
      {...props}
      src={file.src}
      onError={(event) => {
        file.onError();
        onError?.(event);
      }}
    />
  );
}

/** SVG の図の中に置く画像。 */
export function FileSvgImage({ href, ...props }: Omit<ComponentProps<'image'>, 'href'> & { href: string }) {
  const file = useFileSrc(href);
  return <image {...props} href={file.src} onError={file.onError} />;
}

export function FileFrame({ src: url, ...props }: Omit<ComponentProps<'iframe'>, 'src'> & { src: string }) {
  return <iframe {...props} src={useFileSrc(url).src} />;
}

/** 長い動画は、見ている途中で券が切れる。新しい券で読み直し、同じ所から続ける。 */
export function FileVideo({ src: url, ...props }: Omit<ComponentProps<'video'>, 'src'> & { src: string }) {
  const file = useFileSrc(url);
  const resume = useRef<{ at: number; playing: boolean } | null>(null);
  return (
    <video
      {...props}
      src={file.src}
      onError={({ currentTarget: video }) => {
        if (video.currentTime > 0) resume.current = { at: video.currentTime, playing: !video.paused };
        file.onError();
      }}
      onLoadedMetadata={({ currentTarget: video }) => {
        if (!resume.current) return;
        video.currentTime = resume.current.at;
        if (resume.current.playing) void video.play().catch(() => {});
        resume.current = null;
      }}
    />
  );
}

/** ファイルを開くリンク。いつ押しても開けるよう、券を取り直すたびに href を新しくする。 */
export function FileLink({ href, onClick, ...props }: Omit<ComponentProps<'a'>, 'href'> & { href: string }) {
  const ticket = useTicket(href);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || !needsTicket(href) || currentTicket() !== undefined) return;
    // 券がまだ無いか、切れている（スリープから戻った直後など）。取ってから開く
    event.preventDefault();
    // 待ってから開くとポップアップとして止められるので、先に開いておく
    const tab = props.target === '_blank' ? window.open('', '_blank') : window;
    if (tab && tab !== window) tab.opener = null;
    void ensureTicket().then(() => tab?.location.assign(withTicket(href, currentTicket() ?? null)));
  };
  return <a {...props} href={withTicket(href, ticket ?? null)} onClick={open} />;
}
