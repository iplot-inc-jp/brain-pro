import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../persistence/prisma/prisma.service';
import { CryptoService } from './crypto.service';
import { GithubService } from './github.service';
import { ScreenshotImportService } from './screenshot-import.service';
import {
  CodeExtractionService,
  ExtractResult,
} from './code-extraction.service';
import { toColumnDataType } from './column-data-type';
import { watchGone, type KnownMatch, type KnownModel } from '../known-items/known-items';
import { originalValues } from '../operation-history/deleted';

interface SyncSummary {
  apis: number;
  tables: number;
  columns: number;
  statuses: number;
  roles: number;
  /** 前に削除されているので、作り直さなかったもの */
  known: KnownMatch[];
  noop?: boolean;
}

/**
 * GitHub → Claude抽出 → Prisma upsert を束ねる同期サービス。
 * SyncRun のライフサイクル（RUNNING→SUCCESS/FAILED）も管理する。
 * スキーマ貼り付け用の analyzeSchema も提供する。
 */
@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly github: GithubService,
    private readonly extraction: CodeExtractionService,
    private readonly screenshots: ScreenshotImportService,
  ) {}

  /**
   * 1コネクションを同期する。
   * - SyncRun を RUNNING で作成
   * - 最新SHA取得。AUTO かつ SHA が前回と同一なら no-op で SUCCESS
   * - 関連ファイル取得 → Claude抽出 → ApiEndpoint/Table(+Status)/Role を upsert
   * - connection.lastSyncedSha/At を更新
   * - SUCCESS（件数サマリ）で完了。throw 時は FAILED でエラー記録。
   */
  async runSync(
    connectionId: string,
    trigger: 'MANUAL' | 'AUTO',
    apiKey: string,
  ): Promise<{ runId: string; status: string; summary: any }> {
    const connection = await this.prisma.githubConnection.findUnique({
      where: { id: connectionId },
    });
    if (!connection) {
      throw new Error(`GithubConnection not found: ${connectionId}`);
    }

    const run = await this.prisma.syncRun.create({
      data: {
        connectionId,
        status: 'RUNNING',
        trigger,
        startedAt: new Date(),
      },
    });

    try {
      const token = this.crypto.decrypt(connection.tokenEnc);
      const branch = connection.branch || 'main';

      const latestSha = await this.github.getLatestCommitSha(
        connection.repoFullName,
        branch,
        token,
      );

      // AUTO で変化なしなら何もしない。
      if (trigger === 'AUTO' && latestSha === connection.lastSyncedSha) {
        const summary: SyncSummary = {
          apis: 0,
          tables: 0,
          columns: 0,
          statuses: 0,
          roles: 0,
          known: [],
          noop: true,
        };
        await this.prisma.syncRun.update({
          where: { id: run.id },
          data: {
            status: 'SUCCESS',
            commitSha: latestSha,
            summary: summary as any,
            log: 'No changes since last sync (no-op).',
            finishedAt: new Date(),
          },
        });
        return { runId: run.id, status: 'SUCCESS', summary };
      }

      const files = await this.github.fetchRelevantFiles(
        connection.repoFullName,
        branch,
        token,
      );

      const extracted = await this.extraction.extractFromCode(files, apiKey, {
        projectId: connection.projectId,
        area: 'CODE_EXTRACTION',
        userId: null,
      });

      const summary = await this.applyExtractResult(
        connection.projectId,
        extracted,
      );

      // ページ別スクリーンショット（docs/screenshots/）も best-effort で取り込む。
      // 失敗してもコード同期自体は成功扱い（連携の本筋を止めない）。
      let shots: string = '';
      try {
        const s = await this.screenshots.importForConnection(connection);
        shots = ` Screenshots +${s.imported} ~${s.updated} -${s.removed}.`;
      } catch (e) {
        this.logger.warn(
          `Screenshot import skipped for ${connectionId}: ${(e as Error).message}`,
        );
      }

      await this.prisma.githubConnection.update({
        where: { id: connectionId },
        data: { lastSyncedSha: latestSha, lastSyncedAt: new Date() },
      });

      await this.prisma.syncRun.update({
        where: { id: run.id },
        data: {
          status: 'SUCCESS',
          commitSha: latestSha,
          summary: summary as any,
          log: `Processed ${files.length} files.${shots}`,
          finishedAt: new Date(),
        },
      });

      return { runId: run.id, status: 'SUCCESS', summary };
    } catch (err) {
      const message = (err as Error)?.message ?? String(err);
      this.logger.error(`Sync failed for connection ${connectionId}: ${message}`);
      await this.prisma.syncRun.update({
        where: { id: run.id },
        data: {
          status: 'FAILED',
          error: message,
          finishedAt: new Date(),
        },
      });
      return {
        runId: run.id,
        status: 'FAILED',
        summary: { error: message },
      };
    }
  }

  /**
   * スキーマ貼り付けテキストを解析して、プロジェクトの Table/Column/Status を upsert する。
   * （API/ロールはここでは扱わない。テーブル系のみ。）
   */
  async analyzeSchema(
    projectId: string,
    schemaText: string,
    apiKey: string,
  ): Promise<{ tables: number; columns: number; statuses: number; known: KnownMatch[] }> {
    const extracted = await this.extraction.extractFromSchemaText(
      schemaText,
      apiKey,
      { projectId, area: 'CODE_EXTRACTION', userId: null },
    );
    return this.upsertTables(projectId, extracted.tables);
  }

  /** 抽出結果をプロジェクトに反映（API/テーブル/ロール）。 */
  private async applyExtractResult(
    projectId: string,
    extracted: ExtractResult,
  ): Promise<SyncSummary> {
    const apis = await this.upsertApiEndpoints(projectId, extracted.apis);
    const tableCounts = await this.upsertTables(projectId, extracted.tables);
    const roles = await this.upsertRoles(projectId, extracted.roles);

    return {
      apis: apis.count,
      tables: tableCounts.tables,
      columns: tableCounts.columns,
      statuses: tableCounts.statuses,
      roles: roles.count,
      known: [...apis.known, ...tableCounts.known, ...roles.known],
    };
  }

  /** 前に削除したものを止める見張り。同じ名前で作り直してあるものは止めない */
  private async watch(projectId: string, model: KnownModel, select: Record<string, true>) {
    const live = await (this.prisma[model] as unknown as { findMany(args: object): Promise<Record<string, string>[]> }).findMany({
      where: { projectId },
      select,
    });
    return watchGone(this.prisma, model, { projectId }, live.map((row) => Object.keys(select).map((key) => row[key]).join(' ')));
  }

  private async upsertApiEndpoints(
    projectId: string,
    apis: ExtractResult['apis'],
  ): Promise<{ count: number; known: KnownMatch[] }> {
    const gone = await this.watch(projectId, 'apiEndpoint', { method: true, path: true });
    let count = 0;
    for (const api of apis) {
      if (!api.method || !api.path || gone.skips(`${api.method} ${api.path}`)) continue;
      await this.prisma.apiEndpoint.upsert({
        where: {
          projectId_method_path: {
            projectId,
            method: api.method,
            path: api.path,
          },
        },
        update: {
          summary: api.summary ?? undefined,
          sourceFile: api.sourceFile ?? undefined,
        },
        create: {
          projectId,
          method: api.method,
          path: api.path,
          summary: api.summary,
          sourceFile: api.sourceFile,
        },
      });
      count++;
    }
    return { count, known: gone.known() };
  }

  private async upsertTables(
    projectId: string,
    tables: ExtractResult['tables'],
  ): Promise<{ tables: number; columns: number; statuses: number; known: KnownMatch[] }> {
    const gone = await this.watch(projectId, 'table', { name: true });
    let tableCount = 0;
    let columnCount = 0;
    let statusCount = 0;

    for (const table of tables) {
      if (!table.name || gone.skips(table.name)) continue;

      const savedTable = await this.prisma.table.upsert({
        where: {
          projectId_name: { projectId, name: table.name },
        },
        update: {
          displayName: table.displayName ?? undefined,
        },
        create: {
          projectId,
          name: table.name,
          displayName: table.displayName,
        },
      });
      tableCount++;

      // カラム upsert（[tableId, name] でユニーク）。
      const droppedColumns = await this.droppedColumns(savedTable.id);
      let order = 0;
      for (const col of table.columns ?? []) {
        if (!col.name || droppedColumns.has(col.name)) continue;
        const dataType = toColumnDataType(col.dataType);
        await this.prisma.column.upsert({
          where: {
            tableId_name: { tableId: savedTable.id, name: col.name },
          },
          // 型が読み取れなかったときに、登録済みの型を STRING で上書きしない
          update: col.dataType ? { dataType } : {},
          create: {
            tableId: savedTable.id,
            name: col.name,
            dataType,
            order,
          },
        });
        order++;
        columnCount++;
      }

      // ステータス upsert（[tableId, value] でユニーク）。
      for (const status of table.statuses ?? []) {
        if (status.value === undefined || status.value === null) continue;
        await this.prisma.tableStatus.upsert({
          where: {
            tableId_value: { tableId: savedTable.id, value: status.value },
          },
          update: {
            label: status.label ?? undefined,
            order: status.order ?? undefined,
          },
          create: {
            tableId: savedTable.id,
            value: status.value,
            label: status.label,
            order: status.order ?? 0,
          },
        });
        statusCount++;
      }
    }

    return { tables: tableCount, columns: columnCount, statuses: statusCount, known: gone.known() };
  }

  /** 前に削除して、いまは無いカラムの名前 */
  private async droppedColumns(tableId: string): Promise<Set<string>> {
    const [gone, live] = await Promise.all([
      this.prisma.column.findMany({ where: { tableId, isDeleted: true }, select: { id: true, name: true } }),
      this.prisma.column.findMany({ where: { tableId }, select: { name: true } }),
    ]);
    const names = new Set(gone.map((column) => String(originalValues('column', column).name)));
    for (const { name } of live) names.delete(name);
    return names;
  }

  private async upsertRoles(
    projectId: string,
    roles: ExtractResult['roles'],
  ): Promise<{ count: number; known: KnownMatch[] }> {
    const gone = await this.watch(projectId, 'role', { name: true });
    // Role は [projectId, name] のユニーク制約があるので upsert 可能。
    let count = 0;
    for (const role of roles) {
      if (!role.name || gone.skips(role.name)) continue;
      await this.prisma.role.upsert({
        where: {
          projectId_name: { projectId, name: role.name },
        },
        update: {
          type: role.type ?? undefined,
        },
        create: {
          projectId,
          name: role.name,
          type: role.type ?? 'HUMAN',
        },
      });
      count++;
    }
    return { count, known: gone.known() };
  }
}
