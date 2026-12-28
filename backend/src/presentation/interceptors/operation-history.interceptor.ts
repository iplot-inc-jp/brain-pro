import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Response } from 'express';
import { from, Observable, of } from 'rxjs';
import { catchError, concatMap, map } from 'rxjs/operators';
import { OperationHistoryService, type Place } from '../../infrastructure/operation-history/operation-history.service';
import { matchRoute } from '../../infrastructure/operation-history/routes';
import type { CurrentUserPayload } from '../decorators/current-user.decorator';

/**
 * プロジェクトの中身を変えるリクエストの前後を比べて、操作履歴に残す。
 * 画面・API・MCP のどこから変えても同じ所を通るので、どれも⌘Z で戻せる。
 * 記録を待ってから返すのは、直後の⌘Z や一覧に、いまの操作が入っているようにするため。
 */
@Injectable()
export class OperationHistoryInterceptor implements NestInterceptor {
  constructor(private readonly history: OperationHistoryService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest();
    const user = request.user as CurrentUserPayload | undefined;
    const path = String(request.originalUrl ?? request.url ?? '').split('?')[0];
    const route = user?.id ? matchRoute(String(request.method ?? '').toUpperCase(), path) : null;
    if (!user || !route) return next.handle();

    // 画面からのログインには、キーやトークンの項目が付かない
    const actor = { id: user.id, viaApi: user.apiKeyId !== undefined || user.scopeOrgId !== undefined };
    const ignore = (error: unknown) => {
      console.error('[OperationHistory] failed to record:', error);
      return of(null);
    };
    return from(this.history.begin(route, request.body ?? {})).pipe(
      catchError(ignore),
      concatMap((recording) =>
        next.handle().pipe(
          concatMap((result) =>
            recording
              ? from(this.history.finish(recording, actor)).pipe(
                  catchError(ignore),
                  map((kept) => {
                    if (kept) markOperation(context.switchToHttp().getResponse(), recording.place);
                    return result;
                  }),
                )
              : of(result),
          ),
        ),
      ),
    );
  }
}

/** 記録した範囲（例: DFD:<id>、TASK）。画面は、自分が起こした操作をこれで戻せるようにする */
export function markOperation(response: Response, { kind, projectId, targetId }: Place): void {
  if (!response.headersSent) response.setHeader('X-Operation', targetId === projectId ? kind : `${kind}:${targetId}`);
}
