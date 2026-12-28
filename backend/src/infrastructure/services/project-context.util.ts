import { PrismaService } from '../persistence/prisma/prisma.service';
import { charterContextLines, charterPersonIds } from '../../domain';

/**
 * 自然言語→図生成のプロンプトに注入するプロジェクト前提情報を組み立てる。
 * 既存のロール/システム/情報種別の名前を渡すことで、生成結果の表記ゆれ（同義の新規乱造）を防ぐ。
 * 「背景・目的」ページの記入内容（文章と小項目・人もの金の行）は、何のための業務かを
 * 伝える参考として後ろに付ける。
 */
export async function buildProjectContextText(
  prisma: PrismaService,
  projectId: string,
): Promise<string> {
  const [roles, systems, infoTypes, charter, screens] = await Promise.all([
    prisma.role.findMany({
      where: { projectId },
      select: { name: true },
      orderBy: { name: 'asc' },
      take: 50,
    }),
    prisma.system.findMany({
      where: { projectId },
      select: { name: true },
      orderBy: { name: 'asc' },
      take: 50,
    }),
    prisma.informationType.findMany({
      where: { projectId },
      select: { name: true },
      orderBy: { name: 'asc' },
      take: 100,
    }),
    prisma.projectCharter.findUnique({
      where: { projectId },
      select: {
        background: true,
        purpose: true,
        successCriteria: true,
        scopeIn: true,
        scopeOut: true,
        details: true,
      },
    }),
    prisma.screen.findMany({
      where: { projectId },
      select: { code: true, name: true },
      orderBy: [{ order: 'asc' }, { code: 'asc' }],
      take: 100,
    }),
  ]);
  const lines: string[] = [];
  if (roles.length) lines.push(`既存ロール（レーン）: ${roles.map((r) => r.name).join(' / ')}`);
  if (systems.length) lines.push(`既存システム: ${systems.map((s) => s.name).join(' / ')}`);
  if (infoTypes.length)
    lines.push(`情報種別（INPUT/OUTPUT）: ${infoTypes.map((t) => t.name).join(' / ')}`);
  if (screens.length) lines.push(`画面: ${screens.map((s) => `${s.code} ${s.name}`).join(' / ')}`);
  const personIds = charterPersonIds(charter?.details);
  const people = personIds.length
    ? await prisma.stakeholder.findMany({
        where: { projectId, id: { in: personIds } },
        select: { id: true, name: true },
      })
    : [];
  const charterLines = charterContextLines(
    charter,
    new Map(people.map((p) => [p.id, p.name])),
  );
  if (charterLines.length)
    lines.push(
      'プロジェクトの背景・目的（参考。ここに書かれた目標や不足を、業務の手順として足さないこと）:',
      ...charterLines,
    );
  return lines.join('\n');
}
