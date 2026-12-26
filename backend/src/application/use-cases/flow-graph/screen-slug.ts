/**
 * 画面（ページ）の slug を正規化する（先頭スラッシュ付与・末尾スラッシュ除去・空なら "/"）。
 * ページ別スクリーンショットと、ノード⇔画面の紐づけが同じ規則で突き合わせられるよう共有する。
 */
export function normalizeScreenSlug(raw: string | null | undefined): string {
  let s = (raw ?? '').trim();
  if (!s) return '/';
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1) s = s.replace(/\/+$/, '') || '/';
  return s;
}

/**
 * 画面一覧の URL 欄を、URL ごとに分ける。同じ画面を2つの URL で使うとき、
 * 「/orders と /orders/[id]」のように続けて書けるようにする。
 */
export function screenSlugs(path: string | null | undefined): string[] {
  const parts = (path ?? '').trim().split(/(?:\s*[、,，・]\s*|\s+と\s+|\s+)(?=\/)/);
  return Array.from(new Set(parts.filter(Boolean).map(normalizeScreenSlug)));
}

/** 紐づけ入力を正規化し、同じ画面の重複を落とす（先に書かれた方を残す）。 */
export function normalizeNodeScreens(
  screens: Array<{ slug: string; label?: string | null }>,
): Array<{ slug: string; label: string | null; order: number }> {
  const bySlug = new Map<string, { slug: string; label: string | null }>();
  for (const s of screens) {
    const slug = normalizeScreenSlug(s.slug);
    if (!bySlug.has(slug)) bySlug.set(slug, { slug, label: s.label?.trim() || null });
  }
  return Array.from(bySlug.values()).map((s, order) => ({ ...s, order }));
}
