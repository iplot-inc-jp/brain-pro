import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'node:crypto';

/** 券の期限（秒）。画面は切れる前に取り直す */
export const FILE_TICKET_SECONDS = 15 * 60;

/**
 * ファイルを開くための短命の券。
 *
 * 画像やリンクの URL には Authorization を付けられないので、代わりに `?t=` で渡す。
 * 券は「だれか」だけを示し、見てよいかは開くたびにプロジェクトの権限で確かめる。
 * ログイン用の鍵から作った別の鍵で署名するので、券をログインとして使うことも、その逆もできない。
 */
@Injectable()
export class FileTicketService {
  private readonly secret: string;

  constructor(
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.secret = createHmac('sha256', config.get<string>('JWT_SECRET', 'your-secret-key'))
      .update('brain-pro:file-ticket')
      .digest('hex');
  }

  issue(userId: string): { ticket: string; expiresIn: number } {
    const ticket = this.jwt.sign(
      { sub: userId, kind: 'file' },
      { secret: this.secret, expiresIn: FILE_TICKET_SECONDS },
    );
    return { ticket, expiresIn: FILE_TICKET_SECONDS };
  }

  /** 券の持ち主のユーザー ID。期限切れ・別の種類・署名違いは null */
  verify(ticket: string): string | null {
    try {
      const claims = this.jwt.verify<{ sub?: unknown; kind?: unknown }>(ticket, {
        secret: this.secret,
        algorithms: ['HS256'],
      });
      return claims.kind === 'file' && typeof claims.sub === 'string' ? claims.sub : null;
    } catch {
      return null;
    }
  }
}
