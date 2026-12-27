// 全ページのヘッダーを同じ部品でそろえる約束を守っているか。
// ページごとに手で書いたヘッダーは、ボタンが増えるたびに崩れてきたので戻さない。
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '../../..');
const HERE = __dirname;

/** ヘッダーをほかの部品に任せているページ → その部品 */
const DELEGATED: Record<string, string> = {
  'companies/[orgId]/page.tsx': 'components/company/company-header.tsx',
  'companies/[orgId]/ai-settings/page.tsx': 'components/company/company-header.tsx',
  'companies/[orgId]/crm-inbox/page.tsx': 'components/company/company-header.tsx',
  'projects/[projectId]/knowledge/chat-history/page.tsx': 'components/knowledge/activity-history-view.tsx',
  'projects/[projectId]/knowledge/resource-history/page.tsx': 'components/knowledge/activity-history-view.tsx',
  'projects/[projectId]/overview-matrix/[matrixId]/page.tsx':
    'app/(dashboard)/dashboard/projects/[projectId]/overview-matrix/_components/OverviewMatrixEditor.tsx',
};

const pages = (readdirSync(HERE, { recursive: true }) as string[])
  .filter((f) => /(^|\/)page\.tsx$/.test(f))
  .map((f) => relative(HERE, join(HERE, f)))
  .filter((f) => !/\bredirect\(/.test(readFileSync(join(HERE, f), 'utf8')));

describe('ページのヘッダー', () => {
  it.each(pages)('%s は共通のヘッダーを使う', (page) => {
    const own = readFileSync(join(HERE, page), 'utf8');
    const source = DELEGATED[page] ? own + readFileSync(join(SRC, DELEGATED[page]), 'utf8') : own;
    expect(/<(PageHeader|CanvasPage)\b/.test(source), 'PageHeader か CanvasPage を使う').toBe(true);
    // 「?」キーは、メニューに入った「操作方法」のボタンを押しにいくと動かない
    expect(/howto-trigger|howToRef/.test(source), '操作方法はページの状態で開く').toBe(false);
  });
});
