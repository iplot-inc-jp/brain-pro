import { Logger } from '@nestjs/common';

type SqlClient = { $executeRawUnsafe(sql: string): Promise<unknown> };

/**
 * 全体の DFD（flowId=null, isExtra=false）をプロジェクトに1枚へ絞る部分索引。
 * Postgres は NULL を別々の値とみなすため、@@unique([projectId, flowId]) では守れない。
 */
const MAIN_INDEX =
  'CREATE UNIQUE INDEX IF NOT EXISTS "dfd_diagrams_project_main_unique" ' +
  'ON "dfd_diagrams" ("project_id") WHERE "flow_id" IS NULL AND "is_extra" = false';

/** 前の版の索引。残っていると、追加の図を1枚も作れない */
const DROP_LEGACY_INDEX = 'DROP INDEX IF EXISTS "dfd_diagrams_project_l1_unique"';

const MAX_ATTEMPTS = 5;
const logger = new Logger('DfdDiagramIndex');

export async function dropLegacyDfdIndex(prisma: SqlClient): Promise<void> {
  await prisma.$executeRawUnsafe(DROP_LEGACY_INDEX);
}

const isDuplicate = (e: unknown) => (e as { code?: string } | null)?.code === 'P2002';

/** 全体の図を1枚だけ作る。同時に作られたときは、先にできたほうを返す */
export async function findOrInsertMainDfd<T>(
  prisma: SqlClient,
  find: () => Promise<T | null>,
  insert: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const found = await find();
    if (found) return found;
    await dropLegacyDfdIndex(prisma);
    try {
      await prisma.$executeRawUnsafe(MAIN_INDEX);
    } catch (e) {
      // 全体の図が2枚あるプロジェクトが過去にできていると作れない。図を開けないよりは、守りなしで続ける
      logger.warn(`全体の DFD の索引を作れませんでした: ${(e as Error).message}`);
    }
    try {
      return await insert();
    } catch (e) {
      if (!isDuplicate(e) || attempt >= MAX_ATTEMPTS) throw e;
    }
  }
}

/**
 * 追加の図を作る。公開の切り替え中は前の版の API が古い索引を作り直すことがあるので、
 * 作る直前に毎回消し、間に合わずにぶつかったらやり直す。
 */
export async function insertExtraDfd<T>(prisma: SqlClient, insert: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    await dropLegacyDfdIndex(prisma);
    try {
      return await insert();
    } catch (e) {
      if (!isDuplicate(e) || attempt >= MAX_ATTEMPTS) throw e;
    }
  }
}
