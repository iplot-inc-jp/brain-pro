import type { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { pageScreenshotFilePath, screenImageFilePath } from '../../file-paths';
import { screenSlugs } from './screen-slug';

/**
 * URL（ページ）ごとの画面の画像。
 * 画像の置き場所は「ページ別スクリーンショット」と「画面一覧」の2つあり、どちらも URL で結び付く。
 * 1つの URL に、画面も画像も複数ぶら下がる。
 */
export interface PageImage {
  id: string;
  /** 受け渡し口の場所（/api/…/file）か、登録した外部の画像の URL */
  url: string | null;
  title: string;
  source: 'SHOT' | 'SCREEN';
}

interface PageShot {
  id: string;
  slug: string;
  caption: string;
  source: string;
  blobUrl: string | null;
  linkUrl: string | null;
}

interface PageScreen {
  code: string;
  name: string;
  path: string | null;
  images: Array<{ id: string; blobUrl: string; caption: string | null }>;
}

export interface PageImages {
  /** その URL の先頭のスクリーンショット（Figma を含む） */
  shotOf(slug: string): PageShot | undefined;
  /** label（工程に付けた画面名）の頭が画面 ID なら、その画面の画像を先頭にする */
  imagesOf(slug: string, label?: string | null): PageImage[];
}

/** 画面一覧の画像を、URL の画像として見せる形にする。 */
export const screenPageImage = (
  screen: { code: string; name: string },
  image: { id: string; blobUrl: string; caption: string | null },
) => ({
  id: image.id,
  url: screenImageFilePath(image.id, image.blobUrl),
  title: `${screen.code} ${screen.name}${image.caption ? `（${image.caption}）` : ''}`,
});

const startsWithCode = (label: string, code: string) =>
  label.toUpperCase().startsWith(code.toUpperCase()) &&
  !/[0-9A-Za-z]/.test(label.charAt(code.length));

export async function loadPageImages(
  prisma: PrismaService,
  projectId: string,
  slugs: readonly string[],
): Promise<PageImages> {
  const wanted = new Set(slugs);
  const [shots, screens]: [PageShot[], PageScreen[]] = wanted.size
    ? await Promise.all([
        prisma.pageScreenshot.findMany({
          where: { projectId, slug: { in: Array.from(wanted) } },
          select: { id: true, slug: true, caption: true, source: true, blobUrl: true, linkUrl: true },
          orderBy: [{ order: 'asc' }, { caption: 'asc' }],
        }),
        prisma.screen.findMany({
          where: { projectId, path: { not: null }, images: { some: {} } },
          select: {
            code: true,
            name: true,
            path: true,
            images: {
              select: { id: true, blobUrl: true, caption: true },
              orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
            },
          },
          orderBy: [{ order: 'asc' }, { code: 'asc' }],
        }),
      ])
    : [[], []];

  return {
    shotOf: (slug) => shots.find((shot) => shot.slug === slug),
    imagesOf: (slug, label) => {
      const text = label?.trim() ?? '';
      const fromShots = shots.flatMap((shot): PageImage[] => {
        const url = pageScreenshotFilePath(shot.id, shot.blobUrl) ?? (shot.source === 'IMAGE_URL' ? shot.linkUrl : null);
        return shot.slug === slug && url
          ? [{ id: shot.id, url, title: shot.caption || slug, source: 'SHOT' }]
          : [];
      });
      const named: PageImage[] = [];
      const others: PageImage[] = [];
      for (const screen of screens) {
        if (!screenSlugs(screen.path).includes(slug)) continue;
        const list = startsWithCode(text, screen.code) ? named : others;
        for (const image of screen.images) list.push({ ...screenPageImage(screen, image), source: 'SCREEN' });
      }
      return [...named, ...fromShots, ...others];
    },
  };
}
