import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

export type PrismaRequestError =
  | Prisma.PrismaClientKnownRequestError
  | Prisma.PrismaClientValidationError;

export function isPrismaRequestError(error: unknown): error is PrismaRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientValidationError
  );
}

const INTERNAL = {
  status: HttpStatus.INTERNAL_SERVER_ERROR as number,
  code: 'INTERNAL_ERROR',
  message: 'サーバーでエラーが発生しました',
};

/**
 * 入力の誤りが原因の Prisma エラーを、利用者が直せる 400/404/409 に置き換える。
 * 以前は存在しないIDや重複した名前でも 500 になり、画面にも MCP にも理由が出なかった。
 * プログラム側の誤りや接続障害は 500 のままにする（詳細はログだけに残す）。
 */
export function prismaErrorToResponse(error: PrismaRequestError): {
  status: number;
  code: string;
  message: string;
} {
  if (error instanceof Prisma.PrismaClientValidationError) {
    const invalid = error.message.match(
      /Invalid value (?:for argument|provided\. Argument) `(\w+)`[^.]*\.?\s*Expected ([^\n.]+)/,
    );
    if (!invalid) return INTERNAL;
    return {
      status: HttpStatus.BAD_REQUEST,
      code: 'VALIDATION_ERROR',
      message: `「${invalid[1]}」の値が正しくありません（${invalid[2].trim()} が必要です）`,
    };
  }

  const meta = (error.meta ?? {}) as Record<string, unknown>;
  switch (error.code) {
    case 'P2002': {
      const target = Array.isArray(meta.target) ? meta.target.join(', ') : meta.target;
      return {
        status: HttpStatus.CONFLICT,
        code: 'ALREADY_EXISTS',
        message: `同じ内容がすでに登録されています${target ? `（重複した項目: ${String(target)}）` : ''}`,
      };
    }
    case 'P2003': {
      const field = foreignKeyField(meta.field_name ?? meta.constraint);
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_REFERENCE',
        message: `指定した関連データが見つからないか、他のデータから参照されているため処理できません${field ? `（項目: ${field}）` : ''}`,
      };
    }
    case 'P2025':
      return {
        status: HttpStatus.NOT_FOUND,
        code: 'NOT_FOUND',
        message: '対象のデータが見つかりません。すでに削除された可能性があります',
      };
    case 'P2000':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: `入力が長すぎます${meta.column_name ? `（項目: ${String(meta.column_name)}）` : ''}`,
      };
    case 'P2005':
    case 'P2006':
    case 'P2007':
    case 'P2020':
    case 'P2023':
      return {
        status: HttpStatus.BAD_REQUEST,
        code: 'VALIDATION_ERROR',
        message: '入力値の形式が正しくありません',
      };
    default:
      return INTERNAL;
  }
}

/** "tasks_epicId_fkey (index)" → "epicId"。形が違えばそのまま返す。 */
function foreignKeyField(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const constraint = raw.replace(/ \(index\)$/, '');
  return constraint.match(/_([A-Za-z0-9]+)_fkey$/)?.[1] ?? constraint;
}

@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientValidationError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(PrismaExceptionFilter.name);

  catch(exception: PrismaRequestError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, code, message } = prismaErrorToResponse(exception);
    if (status >= 500) this.logger.error(exception.message, exception.stack);
    else this.logger.warn(exception.message);
    response.status(status).json({
      statusCode: status,
      code,
      message,
      timestamp: new Date().toISOString(),
    });
  }
}
