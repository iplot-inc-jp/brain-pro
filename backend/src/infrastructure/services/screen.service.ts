import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, ScreenStatus } from '@prisma/client';
import {
  EntityNotFoundError,
  ValidationError,
  nextScreenCode,
  normalizeNameList,
  normalizeScreenActions,
  normalizeScreenItems,
  normalizeSource,
  normalizeTextList,
  toText,
} from '../../domain';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { BlobStorageService } from './blob-storage.service';

export interface ScreenInput {
  code?: string;
  name?: string;
  path?: string | null;
  purpose?: string | null;
  status?: ScreenStatus;
  roleNames?: string[];
  items?: unknown[];
  actions?: unknown[];
  rules?: string[];
  openQuestions?: string[];
  requirementCodes?: string[];
  flowNames?: string[];
  tableNames?: string[];
  externalRef?: string | null;
  source?: Record<string, unknown> | null;
  confidence?: string | null;
  order?: number;
}

/** リンク先の候補。name で結び、label は見分けるための補足。 */
export interface ScreenLinkOption {
  id: string;
  name: string;
  label?: string;
}

const IMAGE_ORDER = [{ order: 'asc' as const }, { createdAt: 'asc' as const }];
const WITH_IMAGES = { images: { orderBy: IMAGE_ORDER } };

type ImageRow = Prisma.ScreenImageGetPayload<object>;
type ScreenRow = Prisma.ScreenGetPayload<{ include: { images: true } }>;

const isWebUrl = (url: string) => /^https?:\/\//i.test(url);

export function toScreenImageResponse(image: ImageRow) {
  const { blobUrl, createdAt, ...rest } = image;
  return {
    ...rest,
    // サーバーのディスクに置いた画像は URL を持たない（/screen-images/:id/file で読む）
    url: isWebUrl(blobUrl) ? blobUrl : null,
    createdAt: createdAt.toISOString(),
  };
}

function toScreenResponse(screen: ScreenRow) {
  return {
    ...screen,
    images: screen.images.map(toScreenImageResponse),
    createdAt: screen.createdAt.toISOString(),
    updatedAt: screen.updatedAt.toISOString(),
  };
}

/** 画面一覧・画面ごとの仕様・画面の画像。権限の確認は呼び出し側（コントローラー）で行う。 */
@Injectable()
export class ScreenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blob: BlobStorageService,
  ) {}

  async list(projectId: string) {
    const rows = await this.prisma.screen.findMany({
      where: { projectId },
      orderBy: [{ order: 'asc' }, { code: 'asc' }],
      include: WITH_IMAGES,
    });
    return rows.map(toScreenResponse);
  }

  async get(id: string) {
    const row = await this.prisma.screen.findUnique({ where: { id }, include: WITH_IMAGES });
    if (!row) throw new EntityNotFoundError('Screen', id);
    return toScreenResponse(row);
  }

  async projectIdOf(id: string): Promise<string> {
    const row = await this.prisma.screen.findUnique({ where: { id }, select: { projectId: true } });
    if (!row) throw new EntityNotFoundError('Screen', id);
    return row.projectId;
  }

  async create(projectId: string, input: ScreenInput) {
    const existing = await this.prisma.screen.findMany({
      where: { projectId },
      select: { code: true, order: true },
    });
    const data = this.toData(input);
    const code = data.code ?? nextScreenCode(existing.map((s) => s.code));
    const row = await this.unique({ ...input, code }, () =>
      this.prisma.screen.create({
        data: {
          ...data,
          projectId,
          code,
          name: data.name ?? code,
          order: data.order ?? existing.reduce((max, s) => Math.max(max, s.order + 1), 0),
        },
        include: WITH_IMAGES,
      }),
    );
    return toScreenResponse(row);
  }

  async update(id: string, input: ScreenInput) {
    const row = await this.unique(input, () =>
      this.prisma.screen.update({ where: { id }, data: this.toData(input), include: WITH_IMAGES }),
    );
    return toScreenResponse(row);
  }

  async remove(id: string): Promise<void> {
    await this.prisma.screen.delete({ where: { id } });
  }

  /** 画面から名前（番号）で結べる相手。画面側はこれでリンクを作り、入力の候補にも出す。 */
  async linkOptions(projectId: string) {
    const where = { projectId };
    const [roles, requirements, flows, tables] = await Promise.all([
      this.prisma.role.findMany({ where, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.requirement.findMany({
        where: { projectId, code: { not: null } },
        select: { id: true, code: true, title: true },
        orderBy: { code: 'asc' },
      }),
      this.prisma.businessFlow.findMany({
        where,
        select: { id: true, name: true, kind: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.table.findMany({
        where,
        select: { id: true, name: true, displayName: true },
        orderBy: { name: 'asc' },
      }),
    ]);
    return {
      roles: roles as ScreenLinkOption[],
      requirements: requirements.map((r) => ({ id: r.id, name: r.code!, label: r.title })),
      flows: flows.map((f) => ({ id: f.id, name: f.name, label: f.kind })),
      tables: tables.map((t) => ({ id: t.id, name: t.name, label: t.displayName ?? undefined })),
    };
  }

  // ---- 画像 ----

  async addImage(
    projectId: string,
    screenId: string,
    file: { filename: string; mimeType: string; buffer: Buffer },
    caption: string | null,
  ) {
    const screen = await this.prisma.screen.findFirst({
      where: { id: screenId, projectId },
      select: { id: true },
    });
    if (!screen) throw new EntityNotFoundError('Screen', screenId);
    const { url } = await this.blob.save(
      `screens/${projectId}/${screenId}/${Date.now()}-${file.filename}`,
      file.buffer,
      file.mimeType,
    );
    const last = await this.prisma.screenImage.findFirst({
      where: { screenId },
      orderBy: { order: 'desc' },
      select: { order: true },
    });
    const row = await this.prisma.screenImage.create({
      data: {
        projectId,
        screenId,
        blobUrl: url,
        filename: file.filename,
        caption,
        mimeType: file.mimeType,
        size: file.buffer.length,
        order: last ? last.order + 1 : 0,
      },
    });
    return toScreenImageResponse(row);
  }

  async findImage(id: string): Promise<ImageRow> {
    const row = await this.prisma.screenImage.findUnique({ where: { id } });
    if (!row) throw new EntityNotFoundError('ScreenImage', id);
    return row;
  }

  /** 画像を、説明や並び順・別の画面への付け替えで直す。 */
  async updateImage(
    image: ImageRow,
    input: { caption?: string | null; order?: number; screenId?: string },
  ) {
    if (input.screenId !== undefined && input.screenId !== image.screenId) {
      const target = await this.prisma.screen.findFirst({
        where: { id: input.screenId, projectId: image.projectId },
        select: { id: true },
      });
      if (!target) throw new EntityNotFoundError('Screen', input.screenId);
    }
    const row = await this.prisma.screenImage.update({
      where: { id: image.id },
      data: {
        ...(input.caption !== undefined ? { caption: toText(input.caption) } : {}),
        ...(input.order !== undefined ? { order: input.order } : {}),
        ...(input.screenId !== undefined ? { screenId: input.screenId } : {}),
      },
    });
    return toScreenImageResponse(row);
  }

  async removeImage(id: string): Promise<void> {
    await this.prisma.screenImage.delete({ where: { id } });
  }

  /** 画像の本体。別の場所にある画像は URL を返す。 */
  async imageContent(image: ImageRow): Promise<{ redirect: string } | { bytes: Buffer }> {
    if (isWebUrl(image.blobUrl)) return { redirect: image.blobUrl };
    try {
      return { bytes: await this.blob.readUploadFile(image.blobUrl.replace(/^file:\/\//, '')) };
    } catch {
      throw new EntityNotFoundError('ScreenImage', image.id);
    }
  }

  // ---- 内部 ----

  /** 指定された項目だけを、保存する形に直す。 */
  private toData(input: ScreenInput) {
    const data: Partial<Omit<Prisma.ScreenUncheckedCreateInput, 'id' | 'projectId' | 'images'>> = {};
    for (const [key, label] of [['code', '画面 ID'], ['name', '画面名']] as const) {
      if (input[key] === undefined) continue;
      const text = toText(input[key]);
      if (!text) throw new ValidationError(`${label}を入力してください`);
      data[key] = text;
    }
    for (const key of ['path', 'purpose', 'externalRef'] as const) {
      if (input[key] !== undefined) data[key] = toText(input[key]);
    }
    for (const key of ['roleNames', 'requirementCodes', 'flowNames', 'tableNames'] as const) {
      if (input[key] !== undefined) data[key] = normalizeNameList(input[key]);
    }
    for (const key of ['rules', 'openQuestions'] as const) {
      if (input[key] !== undefined) data[key] = normalizeTextList(input[key]);
    }
    if (input.items !== undefined) data.items = asJson(normalizeScreenItems(input.items));
    if (input.actions !== undefined) data.actions = asJson(normalizeScreenActions(input.actions));
    if (input.source !== undefined) {
      const source = normalizeSource(input.source);
      data.source = source ? asJson(source) : Prisma.DbNull;
    }
    if (input.status !== undefined) data.status = input.status;
    if (input.confidence !== undefined) data.confidence = input.confidence;
    if (input.order !== undefined) data.order = input.order;
    return data;
  }

  /** 画面 ID・取り込み元の番号の重なりを、直し方の分かる 409 にする。 */
  private async unique<T>(input: ScreenInput, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (e) {
      const err = e as { code?: string; meta?: { target?: unknown } };
      if (err?.code !== 'P2002') throw e;
      throw new ConflictException(
        /external/i.test(String(err.meta?.target))
          ? `取込元の番号「${input.externalRef}」は、他の画面で使われています`
          : `画面 ID「${input.code}」は、他の画面で使われています`,
      );
    }
  }
}

const asJson = (value: unknown) => value as Prisma.InputJsonValue;
