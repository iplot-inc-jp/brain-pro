import { Injectable, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isSealedOriginal, isVercelBlobUrl } from '../../application/file-paths';
import { BlobStorageService, type OpenedFile } from './blob-storage.service';
import { cleanRange, fitRange } from './file-range';

export interface DeliverableFile {
  id: string;
  filename: string;
  mimeType: string | null;
  /** 本体が DB にあるとき */
  data?: Uint8Array | null;
  /** 保管庫・ディスクの場所（BlobStorageService の目印） */
  ref: string | null;
}

/** その場で開いてよい種類。HTML・SVG のように中でプログラムが動くものは、開かせずに保存にする */
const OPENS_IN_PLACE = /^(image\/(?!svg)[\w.+-]+|(video|audio)\/[\w.+-]+|application\/(pdf|json)|text\/(plain|csv|markdown))$/;

const typeOf = (value: string | null | undefined) =>
  /^[\w.+-]+\/[\w.+-]+$/.exec(value?.split(';')[0].trim().toLowerCase() ?? '')?.[0] ?? 'application/octet-stream';

/**
 * 保管したファイルの中身を返す。権限の確認は呼び出し側（file.controller.ts）で済ませておくこと。
 * 保管庫の URL へは転送せず、必ずここを通して流す。
 */
@Injectable()
export class FileDeliveryService {
  private readonly logger = new Logger(FileDeliveryService.name);

  constructor(private readonly blob: BlobStorageService) {}

  /** 本体が無いときは false（何も返していない）。 */
  async send(req: Request, res: Response, file: DeliverableFile, download: boolean): Promise<boolean> {
    const { ref } = file;
    if (!file.data && (!ref || isSealedOriginal(ref))) return false;
    // 保管庫の外の URL を登録した、以前の添付。このサービスのファイルではないので、そのまま案内する
    if (!file.data && ref && /^https?:\/\//i.test(ref) && !isVercelBlobUrl(ref)) {
      res.redirect(302, ref);
      return true;
    }

    // 中身が替わると ref も替わる。ブラウザは開くたびに確かめに来るので、権限を外せばすぐ止まる
    const etag = `"${createHash('sha1').update(`${file.id}|${ref ?? ''}`).digest('hex')}"`;
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('ETag', etag);
    // 券の入った URL を、開いた先のページへ渡さない
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return true;
    }

    const ifRange = req.headers['if-range'];
    const range = ifRange && ifRange !== etag ? undefined : cleanRange(req.headers.range);
    const opened = file.data ? openBytes(file.data, range) : await this.blob.open(ref!, range);
    if (!opened) return false;
    if (opened === 'bad-range') {
      res.status(416).end();
      return true;
    }

    const type = typeOf(file.mimeType ?? opened.contentType);
    const encoded = encodeURIComponent(Buffer.from(file.filename).toString());
    res.status(opened.status);
    res.setHeader('Content-Type', type + (/;\s*charset=[\w-]+/i.exec(file.mimeType ?? '')?.[0] ?? ''));
    res.setHeader(
      'Content-Disposition',
      download
        ? `attachment; filename="download"; filename*=UTF-8''${encoded}`
        : `${OPENS_IN_PLACE.test(type) ? 'inline' : 'attachment'}; filename="${encoded}"; filename*=UTF-8''${encoded}`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    if (opened.size !== null) res.setHeader('Content-Length', opened.size);
    if (opened.contentRange) res.setHeader('Content-Range', opened.contentRange);
    await pipeline(opened.stream, res).catch((error: NodeJS.ErrnoException) => {
      // 見ている人が途中で閉じただけのときは、知らせない。もう返し始めているので、エラーの返事は作れない
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') this.logger.error(`file ${file.id} was cut off: ${error.message}`);
    });
    return true;
  }
}

function openBytes(data: Uint8Array, range?: string): OpenedFile | 'bad-range' {
  const bytes = Buffer.from(data);
  const part = fitRange(range, bytes.length);
  if (part === 'bad-range') return part;
  const body = part ? bytes.subarray(part.start, part.end + 1) : bytes;
  return {
    status: part ? 206 : 200,
    stream: Readable.from([body]),
    size: body.length,
    contentRange: part ? `bytes ${part.start}-${part.end}/${bytes.length}` : null,
    contentType: null,
  };
}
