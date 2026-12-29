import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { catchError, tap } from 'rxjs/operators';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { DomainError } from '../../domain';
import { domainErrorToStatusAndCode } from '../filters/domain-exception.filter';
import {
  isPrismaRequestError,
  prismaErrorToResponse,
} from '../filters/prisma-exception.filter';

/** 記録対象の HTTP メソッド */
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** body 記録の上限（JSON 文字列の最大長。これを超えたら切り詰める） */
const MAX_BODY_LEN = 4000;
/**
 * 秘匿情報とみなすキー（部分一致・大文字小文字無視）。値を [REDACTED] に置換する。
 * password / token / secret / apiKey / anthropic / pat / credential / authorization 等。
 */
const SENSITIVE_KEY_RE =
  /pass|password|token|secret|apikey|api_key|anthropic|\bpat\b|credential|authorization|privatekey|private_key|accesskey|access_key|clientsecret|refresh|keyjson|key_json/i;
/** 鍵ファイルの中身。項目名を間違えて送られても残さないよう、値でも見分ける。 */
const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/** オブジェクトを再帰的に走査し、秘匿キーの値を [REDACTED] にして返す（配列・ネスト対応） */
function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[TRUNCATED_DEPTH]';
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((v) => redactValue(v, depth + 1));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : redactValue(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string' && PRIVATE_KEY_RE.test(value)) return '[REDACTED]';
  return value;
}

/** リクエストボディを redact 済み JSON 文字列にする（空 or 失敗時は null、上限超は切り詰め） */
function serializeBody(body: Record<string, unknown>): string | null {
  if (!body || typeof body !== 'object' || Object.keys(body).length === 0) {
    return null;
  }
  try {
    let json = JSON.stringify(redactValue(body));
    if (json.length > MAX_BODY_LEN) {
      json = json.slice(0, MAX_BODY_LEN) + '…[TRUNCATED]';
    }
    return json;
  } catch {
    return null;
  }
}

/** メソッド → action の対応 */
const METHOD_ACTION: Record<string, string> = {
  POST: 'CREATE',
  PUT: 'UPDATE',
  PATCH: 'UPDATE',
  DELETE: 'DELETE',
};

/** 記録しないパス（クエリ除去後のパスで判定） */
const EXCLUDED_PATTERNS: RegExp[] = [
  /^\/api\/auth\//, // 認証系（パスワード等を扱うため一切記録しない）
  /^\/api\/webhooks\/ipro-db\//, // ipro-db受信は receipt が監査台帳（公開受信の二重記録を避ける）
  /^\/api\/webhooks\/crm\//, // CRM の受け口。URL の鍵と届いた会話を履歴に残さない（届いた中身は受信箱にある）
  /^\/api\/attachments\/[^/]+\/file$/, // 添付ファイル本体のアップロード/ダウンロード
  /^\/api\/projects\/[^/]+\/google-check$/, // 読めるか確かめるだけで、何も変えない
  /^\/api\/projects\/[^/]+\/(charter|risks|tasks)\/(suggest[a-z-]*|check-dates)$/, // 案を出す・日付を見比べるだけで、何も変えない
  /^\/api\/projects\/[^/]+\/change-logs(\/|$)/, // ChangeLog 自身（自己記録の無限増殖防止）
];

interface RequestUserLike {
  id?: string;
  email?: string;
}

/** id は uuid() か cuid()（ナレッジ・取り込み系）。念のため数値のみも ID とみなす */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CUID_RE = /^c[a-z0-9]{24}$/;

function isIdLike(segment: string): boolean {
  return UUID_RE.test(segment) || CUID_RE.test(segment) || /^\d+$/.test(segment);
}

/**
 * 対象ではなく「操作」を表すパスの末尾（/page-screenshots/link・/gap-items/:id/resolve など）。
 * 履歴に操作名が対象として残らないよう、ひとつ前のリソース名を採用する。
 */
const ACTION_SEGMENTS = new Set([
  'accept', 'assign', 'ai-suggest', 'analyze', 'analyze-schema', 'apply', 'apply-scope-links', 'approve',
  'auto-layout', 'baseline', 'bulk', 'cancel', 'companies', 'csv', 'data-object', 'deals', 'disable', 'domain-assignments',
  'enable', 'extract', 'fetch', 'finalize', 'generate', 'generate-from-issue-tree', 'go-to', 'google-tabs',
  'graph', 'ignore', 'import', 'import-backlog', 'import-excel-ai', 'import-from-dfd', 'import-jira',
  'initialize', 'introspect', 'items', 'json', 'lane-height', 'link', 'link-crud', 'link-flow',
  'merge', 'ops', 'order', 'parse', 'position', 'prepare', 'project', 'redo', 'refine', 'regenerate',
  'register-blob', 'reopen', 'reset', 'resolve', 'resume', 'retry', 'rotate', 'skip', 'sub-project',
  'sync', 'test', 'transition', 'undo', 'upload', 'upsert', 'verification',
]);

/**
 * パスセグメントから entity（対象種別）を導出する。
 *
 * ID らしきセグメントを除いた「最後のリソース名」を採用する。これにより
 * - POST /api/tasks/:id/comments      → comments（旧実装では tasks と誤記録）
 * - POST /api/tasks/:id/attachments   → attachments
 * - POST /api/business-flows/:id/annotations → annotations
 * - PUT  /api/business-flows/:id/definition  → definition
 * のようにサブリソースが正しくラベルされる。末尾が操作名のときは読み飛ばす
 * （POST /api/gap-items/:id/resolve → gap-items）。
 */
export function resolveEntity(segments: string[]): string | null {
  const names = segments.filter((segment) => !isIdLike(segment));
  for (let i = names.length - 1; i > 0; i -= 1) {
    if (!ACTION_SEGMENTS.has(names[i])) return names[i];
  }
  return names[0] ?? segments[0] ?? null;
}

/**
 * トップレベルルート（パスに projectId を含まない）の
 * 「先頭リソース名（列）→ 直後の ID から projectId を引く」対応表。
 *
 * キーは最初の ID らしきセグメントより前のセグメントを '/' 連結したもの。
 * 例: PUT /api/tasks/:id            → キー 'tasks'
 *     DELETE /api/tasks/dependencies/:depId → キー 'tasks/dependencies'
 */
type ProjectIdLookup = (prisma: PrismaService, id: string) => Promise<string | null>;

const PROJECT_ID_LOOKUPS: Record<string, ProjectIdLookup> = {
  // --- projectId を直接持つテーブル ---
  tasks: async (p, id) =>
    (await p.task.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  risks: async (p, id) =>
    (await p.risk.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  'risk-categories': async (p, id) =>
    (await p.riskCategory.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  stakeholders: async (p, id) =>
    (await p.stakeholder.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  meetings: async (p, id) =>
    (await p.meeting.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  inquiries: async (p, id) =>
    (await p.inquiry.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  decisions: async (p, id) =>
    (await p.decision.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  systems: async (p, id) =>
    (await p.system.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  screens: async (p, id) =>
    (await p.screen.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  'screen-images': async (p, id) =>
    (await p.screenImage.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  constraints: async (p, id) =>
    (await p.constraint.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'sub-projects': async (p, id) =>
    (await p.subProject.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'interest-rows': async (p, id) =>
    (await p.interestMatrixRow.findUnique({ where: { id }, select: { projectId: true } }))
      ?.projectId ?? null,
  suppliers: async (p, id) =>
    (await p.supplier.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  products: async (p, id) =>
    (await p.product.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  'demand-data': async (p, id) =>
    (await p.demandData.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'information-types': async (p, id) =>
    (await p.informationType.findUnique({ where: { id }, select: { projectId: true } }))
      ?.projectId ?? null,
  'gap-items': async (p, id) =>
    (await p.gapItem.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  'asis-memos': async (p, id) =>
    (await p.asisMemo.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'tobe-visions': async (p, id) =>
    (await p.tobeVision.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'tobe-roadmaps': async (p, id) =>
    (await p.tobeRoadmap.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'report-calendars': async (p, id) =>
    (await p.reportCalendar.findUnique({ where: { id }, select: { projectId: true } }))
      ?.projectId ?? null,
  'roadmap-phases': async (p, id) =>
    (await p.roadmapPhase.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  phases: async (p, id) =>
    (await p.projectPhase.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'flow-folders': async (p, id) =>
    (await p.flowFolder.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  requirements: async (p, id) =>
    (await p.requirement.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  roles: async (p, id) =>
    (await p.role.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  tables: async (p, id) =>
    (await p.table.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  'business-flows': async (p, id) =>
    (await p.businessFlow.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'issue-trees': async (p, id) =>
    (await p.issueTree.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  attachments: async (p, id) =>
    (await p.attachment.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'api-keys': async (p, id) =>
    (await p.apiKey.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null,
  'meeting-documents': async (p, id) =>
    (await p.meetingDocument.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,
  'dfd-diagrams': async (p, id) =>
    (await p.dfdDiagram.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ??
    null,

  // --- 親をたどって projectId を引くテーブル ---
  'task-comments': async (p, id) =>
    (
      await p.taskComment.findUnique({
        where: { id },
        select: { task: { select: { projectId: true } } },
      })
    )?.task.projectId ?? null,
  'tasks/dependencies': async (p, id) =>
    (
      await p.taskDependency.findUnique({
        where: { id },
        select: { successor: { select: { projectId: true } } },
      })
    )?.successor.projectId ?? null,
  'business-flows/nodes': async (p, id) =>
    (
      await p.flowNode.findUnique({
        where: { id },
        select: { flow: { select: { projectId: true } } },
      })
    )?.flow.projectId ?? null,
  'business-flows/node-links': async (p, id) =>
    (
      await p.flowNodeLink.findUnique({
        where: { id },
        select: { node: { select: { flow: { select: { projectId: true } } } } },
      })
    )?.node.flow.projectId ?? null,
  'tables/crud-mappings': async (p, id) =>
    (
      await p.crudMapping.findUnique({
        where: { id },
        select: { column: { select: { table: { select: { projectId: true } } } } },
      })
    )?.column.table.projectId ?? null,
  'dfd-nodes': async (p, id) =>
    (
      await p.dfdNode.findUnique({
        where: { id },
        select: { diagram: { select: { projectId: true } } },
      })
    )?.diagram.projectId ?? null,
  'dfd-flows': async (p, id) =>
    (
      await p.dfdFlow.findUnique({
        where: { id },
        select: { diagram: { select: { projectId: true } } },
      })
    )?.diagram.projectId ?? null,

  // PUT /api/roles/project/:projectId/order — この UUID 自体が projectId
  'roles/project': (_p, id) => Promise.resolve(id),
};

/**
 * 自動変更履歴インターセプタ。
 *
 * /api/ 配下への書き込み系リクエスト（POST/PUT/PATCH/DELETE）を
 * ChangeLog テーブルに記録する。書き込みは fire-and-forget で行い、
 * リクエストのレイテンシには一切影響を与えない。
 *
 * projectId の解決（優先順）:
 * 1. パス /api/projects/:projectId/...
 * 2. トップレベルルート（/api/tasks/:id 等）は対応表でサーバ側 DB lookup
 *    （ハンドラ実行「前」に発行する。DELETE 後はレコードが消えて引けないため）
 * 3. ハンドラ戻り値の projectId（作成系のトップレベル POST 用）
 *
 * body.projectId は一切信用しない（クライアントが任意の projectId を注入して
 * 無関係なプロジェクトの履歴へ行を偽装できてしまうため）。
 */
@Injectable()
export class ChangeLogInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest();
    const method: string = (request.method ?? '').toUpperCase();
    if (!WRITE_METHODS.has(method)) {
      return next.handle(); // GET 等は記録しない
    }

    // クエリ文字列を除去したパス
    const rawUrl: string = request.originalUrl ?? request.url ?? '';
    const path = rawUrl.split('?')[0];

    if (!path.startsWith('/api/')) {
      return next.handle();
    }
    if (EXCLUDED_PATTERNS.some((re) => re.test(path))) {
      return next.handle();
    }

    const user = (request.user ?? {}) as RequestUserLike;
    const body = (request.body ?? {}) as Record<string, unknown>;

    // /api/ の次のセグメント群
    const segments = path.replace(/^\/api\//, '').split('/').filter(Boolean);
    const entity = resolveEntity(segments);

    // projectId はパス由来のみ信用する（body.projectId は偽装可能なため不使用）
    const pathProjectId =
      segments[0] === 'projects' && segments[1] && isIdLike(segments[1]) ? segments[1] : null;

    // トップレベルルートはハンドラ実行前に projectId を DB から引いておく。
    // await は fire-and-forget の writeLog 内でのみ行うため、レイテンシ影響なし。
    const lookupPromise = pathProjectId ? null : this.lookupProjectId(segments);

    // ハンドラ戻り値から拾った projectId（作成系トップレベル POST 用）
    let handlerProjectId: string | null = null;

    // body.title / name / label / event の先頭 80 文字を summary に
    let summary: string | null = null;
    for (const key of ['title', 'name', 'label', 'event'] as const) {
      const value = body[key];
      if (typeof value === 'string' && value.trim() && !PRIVATE_KEY_RE.test(value)) {
        summary = value.slice(0, 80);
        break;
      }
    }

    // リクエストボディ全体（秘匿情報を redact ＋上限切り詰め）を記録する。
    // DELETE はボディが無いことが多いので null になる。
    const serializedBody = serializeBody(body);

    const writeLog = (statusCode: number | null): void => {
      // fire-and-forget: await せず、失敗してもリクエストには影響させない
      void (async () => {
        try {
          let projectId = pathProjectId;
          if (!projectId && lookupPromise) projectId = await lookupPromise;
          if (!projectId) projectId = handlerProjectId;
          await this.prisma.changeLog.create({
            data: {
              projectId,
              userId: user.id ?? null,
              userEmail: user.email ?? null,
              method,
              path,
              entity,
              action: entity === 'operation-history' ? 'UPDATE' : (METHOD_ACTION[method] ?? null),
              summary,
              body: serializedBody,
              statusCode,
            },
          });
        } catch (error) {
          console.error('[ChangeLogInterceptor] failed to write change log:', error);
        }
      })();
    };

    // tap/catchError 時点では Nest が最終ステータスを response に適用する前
    //（Express 既定 200）のため、response の 'finish'（送出完了）後に実コードを
    // 読む。finish が取れない環境ではメソッド/エラー由来の fallback を使う。
    let logged = false;
    const logOnce = (fallbackStatus: number): void => {
      if (logged) return;
      logged = true;
      const response = context.switchToHttp().getResponse() as {
        statusCode?: unknown;
        writableEnded?: unknown;
        once?: (event: string, listener: () => void) => void;
      } | null;
      const readStatus = (): number =>
        response && typeof response.statusCode === 'number'
          ? response.statusCode
          : fallbackStatus;
      if (response && typeof response.once === 'function') {
        if (response.writableEnded === true) {
          writeLog(readStatus());
          return;
        }
        let done = false;
        const onDone = (): void => {
          if (done) return;
          done = true;
          writeLog(readStatus());
        };
        response.once('finish', onDone);
        response.once('close', onDone); // 接続中断時も close で記録する
      } else {
        writeLog(fallbackStatus);
      }
    };

    const successFallback = method === 'POST' ? 201 : 200;

    return next.handle().pipe(
      tap({
        next: (data) => {
          if (entity === 'operation-history') {
            const restored = (data as { restored?: { direction: string; label: string; count: number } | null } | null)?.restored;
            if (!restored) logged = true; // 戻すものが無かった。何も変わっていないので残さない
            else {
              const what = restored.count > 1 ? `${restored.count}回分の操作` : restored.label;
              const gap = restored.count > 1 ? '' : ' ';
              summary = `${what}${gap}${restored.direction === 'undo' ? 'を戻す' : 'をやり直す'}`;
            }
          }
          const record = data as { projectId?: unknown; id?: unknown } | null | undefined;
          if (record && typeof record === 'object') {
            if (typeof record.projectId === 'string' && record.projectId) {
              handlerProjectId = record.projectId;
            } else if (entity === 'projects' && typeof record.id === 'string' && record.id) {
              // プロジェクト作成（POST /api/projects 等）は戻り値の id が projectId
              handlerProjectId = record.id;
            }
          }
          logOnce(successFallback);
        },
        complete: () => logOnce(successFallback),
      }),
      catchError((error: unknown) => {
        logOnce(resolveErrorStatus(error));
        return throwError(() => error);
      }),
    );
  }

  /**
   * トップレベルルートのパスから projectId を DB lookup する。
   * 該当する対応表がない・ID セグメントがない場合は null を返す。
   */
  private lookupProjectId(segments: string[]): Promise<string | null> | null {
    let idIndex = -1;
    for (let i = 1; i < segments.length; i += 1) {
      if (isIdLike(segments[i])) {
        idIndex = i;
        break;
      }
    }
    if (idIndex < 1) return null;
    const key = segments.slice(0, idIndex).join('/');
    const lookup = PROJECT_ID_LOOKUPS[key];
    if (!lookup) return null;
    return lookup(this.prisma, segments[idIndex]).catch((error) => {
      console.error('[ChangeLogInterceptor] projectId lookup failed:', error);
      return null;
    });
  }
}

/**
 * エラーから HTTP ステータスコードを推定する。
 * ドメイン例外と Prisma の入力エラーは、各 ExceptionFilter と同じ対応表で変換する
 * （EntityNotFoundError → 404, ForbiddenError → 403 等）。
 */
function resolveErrorStatus(error: unknown): number {
  if (error instanceof DomainError) {
    return domainErrorToStatusAndCode(error).status;
  }
  if (isPrismaRequestError(error)) {
    return prismaErrorToResponse(error).status;
  }
  if (error && typeof error === 'object') {
    const maybe = error as { getStatus?: () => number; status?: unknown };
    if (typeof maybe.getStatus === 'function') {
      try {
        const status = maybe.getStatus();
        if (typeof status === 'number') return status;
      } catch {
        // fall through
      }
    }
    if (typeof maybe.status === 'number') {
      return maybe.status;
    }
  }
  return 500;
}
