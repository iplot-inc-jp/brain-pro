import { BadRequestException, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { pageScreenshotIdOf } from '../../application/file-paths';
import { EntityNotFoundError } from '../../domain';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { BlobStorageService } from './blob-storage.service';

export interface RegisterBlobInput {
  projectId: string;
  /** 直接アップロードで返ってきた URL か、ページ別スクリーンショットの受け渡し口（/api/page-screenshots/:id/file） */
  blobUrl: string;
  filename: string;
  mimeType: string;
  size: number;
  displayName?: string | null;
  folder?: string | null;
  phaseId?: string | null;
  taskId?: string | null;
  flowId?: string | null;
  informationTypeId?: string | null;
}

function kindFromMime(mime: string): 'IMAGE' | 'PDF' | 'FILE' {
  if (mime.startsWith('image/')) return 'IMAGE';
  if (mime === 'application/pdf') return 'PDF';
  return 'FILE';
}

/** 本体と、保管庫の場所は外へ出さない */
function toResponse<T extends { data: unknown; blobUrl: unknown }>(row: T): Omit<T, 'data' | 'blobUrl'> {
  const { data: _data, blobUrl: _blobUrl, ...rest } = row;
  return rest;
}

/**
 * client が Blob へ直アップロードした後に Attachment 行を作る（冪等）。
 * 同じファイルが既にあればそれを返す（client の register と本番 onUploadCompleted の二重作成防止）。
 *
 * 登録したものは受け渡し口から読めるようになるので、このプロジェクトのファイルだと確かめられたものだけを通す。
 */
@Injectable()
export class AttachmentRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly blob: BlobStorageService,
  ) {}

  async register(input: RegisterBlobInput) {
    const file = await this.locate(input);
    const existing = await this.prisma.attachment.findFirst({
      where: { projectId: input.projectId, blobUrl: file.ref },
    });
    if (existing) return toResponse(existing);
    await this.assertScopeInProject(input);

    const id = randomUUID();
    const order = await this.prisma.attachment.count({
      where: {
        projectId: input.projectId,
        phaseId: input.phaseId ?? null,
        taskId: input.taskId ?? null,
        informationTypeId: input.informationTypeId ?? null,
        flowId: input.flowId ?? null,
      },
    });
    const created = await this.prisma.attachment.create({
      data: {
        id,
        projectId: input.projectId,
        phaseId: input.phaseId ?? null,
        taskId: input.taskId ?? null,
        flowId: input.flowId ?? null,
        informationTypeId: input.informationTypeId ?? null,
        kind: kindFromMime(input.mimeType),
        filename: input.filename,
        displayName: input.displayName ?? null,
        folder: input.folder ?? null,
        mimeType: input.mimeType,
        url: `/api/attachments/${id}/file`,
        size: file.size ?? input.size,
        order,
        data: null,
        blobUrl: file.ref,
      },
    });
    return toResponse(created);
  }

  /** 送られてきた URL を、保存してある場所に直す。このプロジェクトのファイルでなければ断る。 */
  private async locate(input: RegisterBlobInput): Promise<{ ref: string; size: number | null }> {
    const { projectId, blobUrl } = input;
    const shotId = pageScreenshotIdOf(blobUrl);
    const shot = await this.prisma.pageScreenshot.findFirst({
      where: shotId ? { id: shotId, projectId } : { projectId, blobUrl },
      select: { blobUrl: true, size: true },
    });
    if (shot?.blobUrl) return { ref: shot.blobUrl, size: shot.size };
    const uploaded = shotId ? null : await this.blob.findUpload(projectId, blobUrl);
    if (uploaded) return { ref: uploaded.url, size: uploaded.size };
    throw new BadRequestException(
      'このプロジェクトにアップロードしたファイルではないため、登録できません。画面を読み込み直してから、もう一度アップロードしてください',
    );
  }

  /** 紐づけ先（フェーズ / タスク / フロー / 情報種別）が同じプロジェクトのものか確かめる。 */
  private async assertScopeInProject(input: RegisterBlobInput): Promise<void> {
    const { projectId, phaseId, taskId, flowId, informationTypeId } = input;
    const check = async (name: string, id: string, count: Promise<number>) => {
      if ((await count) === 0) throw new EntityNotFoundError(name, id);
    };
    if (phaseId) {
      await check('Phase', phaseId, this.prisma.projectPhase.count({ where: { id: phaseId, projectId } }));
    }
    if (taskId) {
      await check('Task', taskId, this.prisma.task.count({ where: { id: taskId, projectId } }));
    }
    if (flowId) {
      await check('BusinessFlow', flowId, this.prisma.businessFlow.count({ where: { id: flowId, projectId } }));
    }
    if (informationTypeId) {
      await check(
        'InformationType',
        informationTypeId,
        this.prisma.informationType.count({ where: { id: informationTypeId, projectId } }),
      );
    }
  }
}
