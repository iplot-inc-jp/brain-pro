'use client';

// ページ別スクリーンショット。
// 画面の URL ごとに、画像（アップロード / GitHub / 画像リンク / Figma）、画面一覧の画像、
// その URL を使う業務フローの工程を並べる。GitHub 連携があれば docs/screenshots/ から取り込める。
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { ChevronDown, ChevronRight, ExternalLink, Github, Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { EditGate } from '@/components/edit-gate';
import { useReadOnly } from '@/components/read-only-context';
import { ScreenImageView } from '@/components/screens/screen-image-view';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { ImageViewer, type ViewerImage } from '@/components/ui/image-viewer';
import { PageHeader } from '@/components/ui/page-header';
import {
  figmaEmbedUrl,
  groupByUrl,
  pageScreenshotApi,
  screenshotImageUrl,
  type PageScreenshotList,
  type PageScreenshotSource,
  type UrlGroup,
} from '@/lib/page-screenshots';
import { screenHref } from '@/lib/screens';
import { AddImagesDialog } from './_components/add-images-dialog';

const SOURCE_LABEL: Record<PageScreenshotSource, string> = {
  GITHUB: 'GitHub',
  UPLOAD: 'アップロード',
  IMAGE_URL: '画像リンク',
  FIGMA: 'Figma',
};

const hasImages = (g: UrlGroup) => g.shots.length > 0 || g.screens.some((s) => s.images.length > 0);

const imagesOf = (g: UrlGroup): ViewerImage[] => [
  ...g.shots.flatMap((s) => {
    const url = screenshotImageUrl(s);
    return url ? [{ id: s.id, url, title: s.caption || g.slug, group: g.slug }] : [];
  }),
  ...g.screens.flatMap((s) => s.images.map((i) => ({ ...i, group: g.slug }))),
];

export default function PageScreenshotsPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();

  const [data, setData] = useState<PageScreenshotList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  /** 登録ダイアログの URL。null なら閉じている */
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await pageScreenshotApi.list(projectId));
    } catch (e) {
      setError(e instanceof Error ? e.message : '読み込みに失敗しました');
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleImport = async () => {
    setImporting(true);
    setMessage(null);
    try {
      const s = await pageScreenshotApi.importGithub(projectId);
      setMessage(
        s.total === 0
          ? 'リポジトリの docs/screenshots/ に画像がありませんでした。下の置き方を見て、画像を入れてから、もう一度押してください。'
          : `GitHub から取り込みました：新しく ${s.imported}枚、入れ替え ${s.updated}枚、変わらず ${s.skipped}枚、削除 ${s.removed}枚`,
      );
      if (s.total === 0) setGuideOpen(true);
      await load();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '取り込みに失敗しました');
    } finally {
      setImporting(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('この画像を削除しますか？')) return;
    try {
      await pageScreenshotApi.remove(id);
      setData((d) => (d ? { ...d, items: d.items.filter((i) => i.id !== id) } : d));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '削除できませんでした');
    }
  };

  const groups = useMemo(() => (data ? groupByUrl(data) : []), [data]);
  const withImages = groups.filter(hasImages);
  const withoutImages = groups.filter((g) => !hasImages(g));
  const viewerImages = useMemo(() => groups.flatMap(imagesOf), [groups]);
  const open = (id: string) => setViewing(viewerImages.findIndex((i) => i.id === id));
  const connected = data?.connected ?? false;

  const section = (g: UrlGroup) => (
    <UrlSection
      key={g.slug}
      group={g}
      projectId={projectId}
      canEdit={canEdit}
      onOpen={open}
      onAdd={() => setAddingTo(g.slug)}
      onDelete={(id) => void handleDelete(id)}
    />
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="ページ別スクリーンショット"
        description="画面の URL ごとに、画像を何枚でも登録します。業務フローの工程につなぐと、図の中で画面を見られます。"
        backHref={`/dashboard/projects/${projectId}`}
        backLabel="プロジェクトへ戻る"
        actions={
          <>
            <HowToPanel
              title="ページ別スクリーンショットの使い方"
              steps={[
                '「画像を登録」で画面の URL を入れ、画像を選びます。1つの URL に何枚でも、まとめて登録できます。',
                '同じ URL の画面一覧の画像も、ここに並びます。',
                '業務フローで工程を押し、「画面」→「画面を紐づける」で使う画面を選びます。続けて何枚でも選べます。',
                '業務フローの「画面を表示」を押すと、工程の横に画像が並びます。',
                '画像を押すと全画面で開きます。← → で前後の画像へ、Esc で閉じます。',
              ]}
            />
            {canEdit && connected && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleImport()}
                disabled={importing}
                title={`${data?.repoFullName ?? ''} の docs/screenshots/ から取り込みます`}
              >
                {importing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Github className="mr-1.5 h-4 w-4" />}
                GitHub から取り込む
              </Button>
            )}
            {canEdit && (
              <Button size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={() => setAddingTo('')}>
                <Plus className="mr-1.5 h-4 w-4" />
                画像を登録
              </Button>
            )}
          </>
        }
      />

      {message && (
        <div role="status" className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">
          {message}
        </div>
      )}

      <GithubGuide
        projectId={projectId}
        open={guideOpen}
        onToggle={() => setGuideOpen((v) => !v)}
        connectedRepo={connected ? data?.repoFullName ?? '' : null}
      />

      {error ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12">
            <p className="mb-4 text-red-600">{error}</p>
            <Button variant="outline" onClick={() => void load()}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              再読み込み
            </Button>
          </CardContent>
        </Card>
      ) : !data ? (
        <div className="flex h-[300px] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
        </div>
      ) : groups.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <p className="mb-1 font-medium text-gray-700">画像がまだありません</p>
            <p className="text-sm text-gray-500">「画像を登録」で、画面の URL と画像を入れてください。</p>
          </CardContent>
        </Card>
      ) : (
        <EditGate dim={false}>
          <div className="space-y-8">
            {withImages.map(section)}
            {withoutImages.length > 0 && (
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-gray-700">画像がまだ無い URL（{withoutImages.length}件）</h2>
                <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
                  {withoutImages.map((g) => (
                    <div key={g.slug} className="px-3 py-2">
                      {section(g)}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </EditGate>
      )}

      {addingTo !== null && (
        <AddImagesDialog
          projectId={projectId}
          initialUrl={addingTo}
          knownUrls={groups.map((g) => g.slug)}
          onAdded={load}
          onClose={() => setAddingTo(null)}
        />
      )}

      {viewing !== null && viewing >= 0 && (
        <ImageViewer images={viewerImages} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

function UrlSection({
  group: g,
  projectId,
  canEdit,
  onOpen,
  onAdd,
  onDelete,
}: {
  group: UrlGroup;
  projectId: string;
  canEdit: boolean;
  onOpen: (imageId: string) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
}) {
  const images = imagesOf(g);
  const figmas = g.shots.filter((s) => s.source === 'FIGMA' && s.linkUrl);
  const shotById = new Map(g.shots.map((s) => [s.id, s]));
  return (
    <section aria-label={g.slug}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-sm font-semibold text-gray-900">{g.slug}</span>
        {images.length > 0 && <span className="text-xs text-gray-500">{images.length}枚</span>}
        {g.screens.map((s) => (
          <Link key={s.id} href={screenHref(projectId, s.id)} className="text-xs text-blue-700 hover:underline">
            {s.code} {s.name}
          </Link>
        ))}
        {canEdit && (
          <Button variant="outline" size="sm" onClick={onAdd} className="ml-auto h-7 px-2 text-xs">
            <Plus className="mr-1 h-3.5 w-3.5" />
            画像を足す
          </Button>
        )}
      </div>
      {g.usedIn.length > 0 && (
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
          <span>使っている工程</span>
          {g.usedIn.map((u) => (
            <Link
              key={u.nodeId}
              href={`/dashboard/projects/${projectId}/flows/${u.flowId}`}
              className="text-blue-700 hover:underline"
            >
              {u.flowName}：{u.nodeLabel}
            </Link>
          ))}
        </p>
      )}
      {(images.length > 0 || figmas.length > 0) && (
        <ul className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {images.map((image) => {
            const shot = shotById.get(image.id);
            return (
              <li key={image.id} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                <button
                  type="button"
                  onClick={() => onOpen(image.id)}
                  aria-label={`${image.title}を全画面で見る`}
                  title="全画面で見る"
                  className="block aspect-video w-full cursor-zoom-in bg-gray-50"
                >
                  <ScreenImageView
                    image={{ id: image.id, url: image.url, caption: image.title }}
                    className="h-full w-full object-cover object-top"
                  />
                </button>
                <CardFoot
                  title={image.title}
                  source={shot ? SOURCE_LABEL[shot.source] : '画面一覧'}
                  linkUrl={shot?.linkUrl ?? null}
                  onDelete={canEdit && shot ? () => onDelete(shot.id) : undefined}
                />
              </li>
            );
          })}
          {figmas.map((shot) => (
            <li key={shot.id} className="overflow-hidden rounded-lg border border-gray-200 bg-white">
              <iframe
                src={figmaEmbedUrl(shot.linkUrl!)}
                title={shot.caption || shot.slug}
                className="aspect-video w-full border-0"
                allowFullScreen
              />
              <CardFoot
                title={shot.caption || shot.slug}
                source={SOURCE_LABEL.FIGMA}
                linkUrl={shot.linkUrl}
                onDelete={canEdit ? () => onDelete(shot.id) : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CardFoot({
  title,
  source,
  linkUrl,
  onDelete,
}: {
  title: string;
  source: string;
  linkUrl: string | null;
  onDelete?: () => void;
}) {
  return (
    <div className="flex items-center gap-2 border-t border-gray-200 px-2 py-1.5">
      <span className="min-w-0 flex-1 truncate text-xs text-gray-700" title={title}>
        {title}
      </span>
      <span className="shrink-0 text-[10px] text-gray-500">{source}</span>
      {linkUrl && (
        <a
          href={linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 text-gray-400 hover:text-blue-600"
          title="元のリンクを開く"
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      )}
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          title="削除"
          aria-label={`${title}を削除`}
          className="shrink-0 text-gray-400 hover:text-red-600"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function GithubGuide({
  projectId,
  open,
  onToggle,
  connectedRepo,
}: {
  projectId: string;
  open: boolean;
  onToggle: () => void;
  /** 連携済みのリポジトリ名。未連携なら null */
  connectedRepo: string | null;
}) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <Card className="border-gray-200 bg-white">
      <CardContent className="p-0 text-sm text-gray-700">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex w-full items-center gap-2 px-4 py-2.5 text-left font-medium text-gray-800"
        >
          <Chevron className="h-4 w-4 text-gray-400" />
          GitHub から取り込む方法
          <span className="text-xs font-normal text-gray-500">
            {connectedRepo === null ? '（まだつないでいません）' : `（${connectedRepo} とつないでいます）`}
          </span>
        </button>
        {open && (
          <ol className="list-decimal space-y-2 border-t border-gray-200 py-3 pl-9 pr-4">
            <li>
              <Link href={`/dashboard/projects/${projectId}/integrations`} className="text-blue-700 underline">
                外部連携
              </Link>
              でリポジトリをつなぎます。最初の1回だけです。
            </li>
            <li>
              リポジトリの docs/screenshots/ に画像を置きます。フォルダの名前が画面の URL、ファイルの名前が説明になります。
              <pre className="mt-1 overflow-x-auto rounded-md border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-800">
                {`docs/screenshots/
├─ login.png              →  /login
└─ orders/
    └─ list/
        ├─ filled.png     →  /orders/list（説明: filled）
        └─ empty.png      →  /orders/list（説明: empty）`}
              </pre>
            </li>
            <li>
              この画面の右上に出る「GitHub から取り込む」を押します。2回目からは変わった画像だけを入れ替え、リポジトリから消した画像はここからも消します。
            </li>
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
