import { Injectable, Logger } from '@nestjs/common';
import { EntityNotFoundError, ValidationError } from '../../domain';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { CryptoService } from '../services/crypto.service';
import {
  GoogleServiceAccount,
  ServiceAccountTokenError,
  loadServiceAccount,
  parseServiceAccountKey,
  requestServiceAccountToken,
} from './lib/google-service-account';

/** 使うサービスアカウント（鍵は含まない）。 */
export interface ServiceAccountInfo {
  email: string;
  /** ORGANIZATION = 会社が登録したもの / SYSTEM = 環境変数の、全社共通のもの */
  source: 'ORGANIZATION' | 'SYSTEM';
  organizationId: string;
  updatedAt: Date | null;
}

/**
 * Google のサービスアカウントの登録と、アクセストークンの発行。
 * 鍵は暗号化して保存し、トークンを取る瞬間だけ復号する。鍵そのものはこのクラスの外へ出さない。
 */
@Injectable()
export class GoogleServiceAccountService {
  private readonly logger = new Logger(GoogleServiceAccountService.name);
  private readonly system: GoogleServiceAccount | null;
  /** 暗号文をキーにする。登録し直すと暗号文が変わるので、古い鍵のトークンは使われない。 */
  private readonly tokens = new Map<string, { value: string; expiresAt: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {
    this.system = loadServiceAccount(process.env.GOOGLE_SA_KEY_B64);
    if (process.env.GOOGLE_SA_KEY_B64?.trim() && !this.system) {
      this.logger.warn('GOOGLE_SA_KEY_B64 を読み取れません（鍵 JSON を base64 にした値を設定してください）');
    }
  }

  /** 会社が登録したもの。無ければ全社共通のもの。どちらも無ければ null。 */
  async forOrganization(organizationId: string): Promise<ServiceAccountInfo | null> {
    const own = await this.prisma.organizationGoogleServiceAccount.findUnique({
      where: { organizationId },
      select: { email: true, updatedAt: true },
    });
    if (own) return { ...own, source: 'ORGANIZATION', organizationId };
    return this.system
      ? { email: this.system.email, source: 'SYSTEM', organizationId, updatedAt: null }
      : null;
  }

  async forProject(projectId: string): Promise<ServiceAccountInfo | null> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { organizationId: true },
    });
    return project ? this.forOrganization(project.organizationId) : null;
  }

  /** 鍵を確かめて（実際にトークンを1回取って）から保存する。 */
  async register(organizationId: string, keyJson: string, userId: string): Promise<void> {
    const account = parseServiceAccountKey(keyJson);
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true },
    });
    if (!organization) throw new EntityNotFoundError('Organization', organizationId);

    await requestServiceAccountToken(account).catch((error: ServiceAccountTokenError) => {
      this.logger.warn(error.message);
      throw new ValidationError(
        error.rejected
          ? 'Google がこのキーを受け付けませんでした。Google Cloud で、サービスアカウントとキーが有効か確認し、新しいキー（JSON）を作成して登録してください'
          : 'Google に接続できず、キーを確認できませんでした。しばらく待ってから、再度登録してください',
      );
    });

    const data = {
      email: account.email,
      keyEnc: this.crypto.encrypt(
        JSON.stringify({ client_email: account.email, private_key: account.privateKey }),
      ),
      createdById: userId,
    };
    await this.prisma.organizationGoogleServiceAccount.upsert({
      where: { organizationId },
      update: data,
      create: { organizationId, ...data },
      select: { id: true },
    });
  }

  async remove(organizationId: string): Promise<void> {
    await this.prisma.organizationGoogleServiceAccount.deleteMany({ where: { organizationId } });
  }

  async accessToken(info: ServiceAccountInfo): Promise<string> {
    const keyEnc =
      info.source === 'SYSTEM'
        ? null
        : (
            await this.prisma.organizationGoogleServiceAccount.findUnique({
              where: { organizationId: info.organizationId },
              select: { keyEnc: true },
            })
          )?.keyEnc;
    const cacheKey = keyEnc ?? 'SYSTEM';
    const cached = this.tokens.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const account = info.source === 'SYSTEM' ? this.system : this.openKey(keyEnc);
    if (!account) throw new Error('サービスアカウントの鍵を読み出せません（登録し直してください）');
    const token = await requestServiceAccountToken(account);
    this.tokens.forEach((value, key) => {
      if (value.expiresAt <= Date.now()) this.tokens.delete(key);
    });
    this.tokens.set(cacheKey, token);
    return token.value;
  }

  private openKey(keyEnc: string | null | undefined): GoogleServiceAccount | null {
    if (!keyEnc) return null;
    try {
      return loadServiceAccount(this.crypto.decrypt(keyEnc));
    } catch {
      return null;
    }
  }
}
