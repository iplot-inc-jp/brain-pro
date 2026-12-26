import { Body, Controller, Headers, HttpCode, HttpException, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CrmConnectionService } from '../../infrastructure/crm-inbox/crm-connection.service';
import { parseCrmEvent } from '../../infrastructure/crm-inbox/crm-event';
import { CrmIngestService } from '../../infrastructure/crm-inbox/crm-ingest.service';
import { verifyIproWebhookSignature } from '../../infrastructure/services/ipro-webhook-signature';
import { Public } from '../decorators/public.decorator';

const MAX_RAW_BODY_BYTES = 1024 * 1024;
const TOLERANCE_SECONDS = 300;

type RawBodyRequest = Request & { rawBody?: string };

@ApiTags('CRM受信箱')
@Controller('webhooks/crm')
export class CrmWebhookController {
  constructor(
    private readonly connections: CrmConnectionService,
    private readonly ingest: CrmIngestService,
  ) {}

  @Public()
  @Post(':token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'CRM からチャットの発言と議事録を受信（署名を検証する。ログイン不要）' })
  async receive(
    @Param('token') token: string,
    @Headers('x-ipro-event-id') eventId: string | undefined,
    @Headers('x-ipro-event-type') eventType: string | undefined,
    @Headers('x-ipro-timestamp') timestamp: string | undefined,
    @Headers('x-ipro-signature') signature: string | undefined,
    @Req() request: RawBodyRequest,
    @Body() body: unknown,
  ): Promise<{ ok: true; duplicate: boolean }> {
    const { rawBody } = request;
    if (!rawBody) throw new HttpException('raw body is required', HttpStatus.BAD_REQUEST);
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_RAW_BODY_BYTES) {
      throw new HttpException('payload too large', HttpStatus.PAYLOAD_TOO_LARGE);
    }
    const connection = await this.connections.findByToken(token);
    if (!connection) throw new HttpException('invalid webhook credentials', HttpStatus.UNAUTHORIZED);

    // ここから先の失敗は、受信箱の画面で管理者が読めるように理由を残す
    const reject = async (status: HttpStatus, message: string, reason: string): Promise<never> => {
      await this.connections.recordError(connection.id, reason);
      throw new HttpException(message, status);
    };
    const signed = verifyIproWebhookSignature({
      rawBody,
      timestamp: timestamp ?? '',
      signature: signature ?? '',
      secret: connection.secret,
      toleranceSeconds: TOLERANCE_SECONDS,
    });
    if (!signed) {
      const late = Math.abs(Date.now() / 1000 - Number(timestamp)) > TOLERANCE_SECONDS;
      return reject(
        HttpStatus.UNAUTHORIZED,
        'invalid webhook signature',
        late
          ? '送られてきた時刻が5分以上ずれています。CRM のサーバーの時計を確かめてください'
          : '署名が合いません。CRM に貼った「署名の鍵」を確かめてください',
      );
    }
    const event = parseCrmEvent(body);
    const { eventId: sentId, eventType: sentType } = (body ?? {}) as Record<string, unknown>;
    if (!event || eventId !== sentId || eventType !== sentType) {
      return reject(
        HttpStatus.BAD_REQUEST,
        'malformed webhook envelope',
        '届いた内容の形が決まりと違うため、受け取れませんでした。CRM の送り方を確かめてください',
      );
    }

    let duplicate = false;
    if (event.kind !== 'PING') {
      try {
        ({ duplicate } = await this.ingest.receive(connection.id, event));
      } catch (error) {
        console.error('[CrmWebhookController]', error);
        return reject(
          HttpStatus.SERVICE_UNAVAILABLE,
          'temporarily unavailable',
          '届いた内容を保存できませんでした。CRM が自動で送り直すのを待ってください',
        );
      }
    }
    await this.connections.recordReceived(connection.id);
    return { ok: true, duplicate };
  }
}
