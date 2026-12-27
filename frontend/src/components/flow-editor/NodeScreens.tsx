'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Monitor, Plus, X } from 'lucide-react';
import { ScreenImageView } from '@/components/screens/screen-image-view';
import { ImageViewer, type ViewerImage } from '@/components/ui/image-viewer';
import { pageScreenshotApi, screenCandidates, type ScreenCandidate } from '@/lib/page-screenshots';
import type { NodeScreen } from './flow-types';

/** 保存時に送る形。画面の並び順は配列の順。 */
export type NodeScreenInput = { slug: string; label?: string | null };

/** ノード上の「画面」バッジ。ホバーでスクリーンショットを拡大プレビューする。 */
export function NodeScreenBadge({ screens }: { screens: NodeScreen[] }) {
  if (screens.length === 0) return null;
  const preview = screens.find((s) => s.imageUrl);
  return (
    <span className="group/screen relative flex min-w-0 items-center gap-0.5 text-[10px] text-blue-600">
      <Monitor className="h-2.5 w-2.5 shrink-0" />
      <span className="max-w-[96px] truncate">
        {screens.length === 1 ? screens[0].label || screens[0].slug : `画面 ${screens.length}`}
      </span>
      <span className="pointer-events-none invisible absolute left-1/2 top-4 z-50 w-64 -translate-x-1/2 rounded-lg border border-gray-200 bg-white p-2 text-left opacity-0 shadow-xl transition-opacity duration-100 group-hover/screen:visible group-hover/screen:opacity-100">
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview.imageUrl!}
            alt={preview.label || preview.slug}
            className="mb-1.5 max-h-44 w-full rounded border border-gray-100 object-contain"
          />
        )}
        {screens.map((s) => (
          <span key={s.slug} className="block truncate text-[11px] text-gray-700">
            {s.label ? `${s.label} ` : ''}
            <span className="font-mono text-[10px] text-gray-400">{s.slug}</span>
          </span>
        ))}
      </span>
    </span>
  );
}

/**
 * ノードのプロパティ内「画面」欄。この工程で使う画面を、画面一覧とページ別スクリーンショットの
 * URL から選んで紐づける。まだ登録の無い画面（TOBE など）も URL を入力して紐づけられる。
 */
export function NodeScreensSection({
  screens,
  projectId,
  onSave,
}: {
  screens: NodeScreen[];
  projectId?: string;
  onSave?: (screens: NodeScreenInput[]) => Promise<void> | void;
}) {
  const [all, setAll] = useState<ScreenCandidate[]>([]);
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  // 保存中も続けて選べるように、選んだ結果を先に見せる。保存は1つずつ、いちばん新しい内容で行う。
  const [wanted, setWanted] = useState<NodeScreenInput[] | null>(null);
  const wantedRef = useRef<NodeScreenInput[] | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!adding || !projectId) return;
    let cancelled = false;
    pageScreenshotApi
      .list(projectId)
      .then((r) => !cancelled && setAll(screenCandidates(r)))
      .catch(() => !cancelled && setAll([]));
    return () => {
      cancelled = true;
    };
  }, [adding, projectId]);

  const typed = query.trim();
  const candidates = useMemo(() => {
    const q = typed.toLowerCase();
    return all.filter((c) => !q || [c.slug, ...c.names, ...c.captions].some((t) => t.toLowerCase().includes(q)));
  }, [all, typed]);

  const current = wanted ?? screens.map((s) => ({ slug: s.slug, label: s.label }));
  const isLinked = (slug: string) => current.some((s) => s.slug === slug);
  const typedSlug = typed && (typed.startsWith('/') ? typed : `/${typed}`);
  // 画面名や ID で見つかっているときは、その文字を URL として足す行は出さない
  const canAddTyped =
    !!typedSlug && !isLinked(typedSlug) && (typed.startsWith('/') ? !all.some((c) => c.slug === typedSlug) : candidates.length === 0);

  const save = (next: NodeScreenInput[]) => {
    if (!onSave) return;
    wantedRef.current = next;
    setWanted(next);
    queueRef.current = queueRef.current.then(async () => {
      if (wantedRef.current !== next) return;
      try {
        await onSave(next);
      } finally {
        if (wantedRef.current === next) {
          wantedRef.current = null;
          setWanted(null);
        }
      }
    });
  };
  const toggle = (c: ScreenCandidate) => {
    const q = typed.toLowerCase();
    const label = c.names.find((name) => q && name.toLowerCase().includes(q)) ?? c.names[0] ?? null;
    save(isLinked(c.slug) ? current.filter((s) => s.slug !== c.slug) : [...current, { slug: c.slug, label }]);
  };
  const addTyped = () => {
    setQuery('');
    save([...current, { slug: typedSlug, label: null }]);
  };

  if (!onSave && screens.length === 0) return null;

  const images: ViewerImage[] = screens.flatMap((s) => s.images.map((i) => ({ ...i, group: s.slug })));

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-medium text-gray-500">画面（この工程で使うページ）</span>
        {projectId && (
          <Link
            href={`/dashboard/projects/${projectId}/page-screenshots`}
            target="_blank"
            className="flex items-center gap-0.5 text-[11px] text-blue-600 hover:underline"
          >
            画像を足す
            <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>

      <ul className="space-y-1">
        {screens.map((s) => (
          <li key={s.slug} className="flex items-center gap-2 rounded border border-gray-200 p-1.5">
            {s.images.length > 0 ? (
              <button
                type="button"
                onClick={() => setViewing(images.findIndex((i) => i.id === s.images[0].id))}
                className="shrink-0 cursor-zoom-in"
                title="全画面で見る"
                aria-label={`${s.slug} の画像を全画面で見る`}
              >
                <Thumbnail image={s.images[0]} />
              </button>
            ) : (
              <Thumbnail />
            )}
            <div className="min-w-0 flex-1">
              {onSave ? (
                <input
                  defaultValue={s.label ?? ''}
                  placeholder="画面名（任意）"
                  aria-label={`${s.slug} の画面名`}
                  onBlur={(e) => {
                    const label = e.target.value.trim() || null;
                    if (label === s.label) return;
                    save(current.map((c) => (c.slug === s.slug ? { ...c, label } : c)));
                  }}
                  className="w-full rounded border border-transparent px-1 text-xs text-gray-800 hover:border-gray-200 focus:border-blue-400 focus:outline-none"
                />
              ) : (
                s.label && <div className="truncate px-1 text-xs text-gray-800">{s.label}</div>
              )}
              <div className="truncate px-1 text-[10px] text-gray-400">
                <span className="font-mono">{s.slug}</span>
                {s.images.length > 1 && `（画像 ${s.images.length}枚）`}
                {!s.hasScreenshot && '（画像なし）'}
              </div>
            </div>
            {s.figmaUrl && (
              <a
                href={s.figmaUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[10px] text-blue-600 hover:underline"
              >
                Figma
              </a>
            )}
            {onSave && (
              <button
                type="button"
                onClick={() => save(current.filter((c) => c.slug !== s.slug))}
                className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                title="紐づけを外す"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </li>
        ))}
      </ul>

      {onSave && !adding && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="mt-1 flex items-center gap-1 text-xs text-blue-600 hover:underline"
        >
          <Plus className="h-3.5 w-3.5" />
          画面を紐づける
        </button>
      )}
      {onSave && adding && (
        <div className="mt-1 rounded border border-gray-200 p-1.5">
          <div className="flex items-center gap-1">
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAdding(false);
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                if (canAddTyped) addTyped();
                else if (typed && candidates.length > 0 && !isLinked(candidates[0].slug)) toggle(candidates[0]);
              }}
              placeholder="画面の ID・名前・URL で探す（例: /orders/new）"
              className="min-w-0 flex-1 rounded border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="shrink-0 rounded px-2 py-1 text-xs text-gray-600 hover:bg-gray-100"
            >
              閉じる
            </button>
          </div>
          <div className="mt-1 max-h-60 overflow-auto">
            {canAddTyped && (
              <button
                type="button"
                onClick={addTyped}
                className="flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-xs hover:bg-blue-50"
              >
                <Plus className="h-3.5 w-3.5 text-blue-600" />
                <span className="truncate">
                  <span className="font-mono">{typedSlug}</span> を紐づける
                </span>
              </button>
            )}
            {candidates.map((c) => (
              <label
                key={c.slug}
                className="flex w-full cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-left hover:bg-blue-50"
              >
                <input type="checkbox" checked={isLinked(c.slug)} onChange={() => toggle(c)} className="shrink-0" />
                <Thumbnail image={c.images[0]} />
                <span className="min-w-0 flex-1">
                  {c.names.map((name) => (
                    <span key={name} className="block truncate text-xs text-gray-800">
                      {name}
                    </span>
                  ))}
                  <span className="block truncate text-[10px] text-gray-500">
                    <span className="font-mono">{c.slug}</span>
                    {c.images.length > 1 && ` ${c.images.length}枚`}
                  </span>
                </span>
              </label>
            ))}
            {!canAddTyped && candidates.length === 0 && (
              <p className="px-1.5 py-1 text-[11px] text-gray-400">
                候補がありません。URL を入力すると、登録の無い画面も紐づけられます。
              </p>
            )}
          </div>
        </div>
      )}

      {viewing !== null && images[viewing] && (
        <ImageViewer images={images} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

function Thumbnail({ image }: { image?: { id: string; url: string | null } }) {
  if (!image) {
    return (
      <span className="flex h-8 w-12 shrink-0 items-center justify-center rounded bg-gray-100 text-gray-300">
        <Monitor className="h-4 w-4" />
      </span>
    );
  }
  return (
    <ScreenImageView
      image={{ id: image.id, url: image.url, caption: null }}
      className="h-8 w-12 shrink-0 rounded border border-gray-100 object-cover object-top"
    />
  );
}
