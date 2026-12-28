import { Prisma } from '@prisma/client';
import { EntityNotFoundError, ValidationError } from '../../domain';
import { normalizeSource } from '../../domain/services/record-provenance';

/**
 * 確認事項・ご意見（Inquiry）と決定の記録（Decision）に共通の項目の扱い。
 */

/** 番号の配列から、前後の空白・空・重なりを除く。 */
export function normalizeCodes(codes: string[]): string[] {
  return [...new Set(codes.map((c) => c.trim()).filter(Boolean))];
}

/** 「日」だけを持つ項目（その日の UTC 0 時）を YYYY-MM-DD にする。 */
export function dayString(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** 空文字は「なし」として扱う（undefined は「変えない」のまま）。 */
export function emptyToNull(v: string | null | undefined): string | null | undefined {
  return v === undefined ? undefined : v?.trim() || null;
}

export function requireTitle(title: string | null | undefined): string {
  const t = title?.trim();
  if (!t) throw new ValidationError('題名を入力してください');
  return t;
}

/** Json 列に渡す値（DB の NULL は DbNull で渡す）。 */
export function sourceInput(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return (normalizeSource(value) as Prisma.InputJsonObject | null) ?? Prisma.DbNull;
}

/** 参照先が同じプロジェクトのものか確かめる（未指定・null は何もしない）。 */
export async function assertInProject(
  entity: string,
  delegate: { findFirst(args: unknown): Promise<unknown> },
  projectId: string,
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await delegate.findFirst({ where: { id, projectId }, select: { id: true } });
  if (!row) throw new EntityNotFoundError(entity, id);
}
