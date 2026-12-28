import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { TokenService, TokenPayload } from '../../domain';

/**
 * JWTによるトークンサービス実装
 */
@Injectable()
export class JwtTokenService implements TokenService {
  constructor(private readonly jwtService: JwtService) {}

  generateAccessToken(payload: TokenPayload): string {
    return this.jwtService.sign(payload);
  }

  verifyToken(token: string): TokenPayload | null {
    try {
      const payload = this.jwtService.verify<TokenPayload & { kind?: unknown }>(token);
      // kind のある JWT は用途の決まった券（ファイル用など）。ログインとしては受け付けない
      return payload.kind === undefined ? payload : null;
    } catch {
      return null;
    }
  }
}

