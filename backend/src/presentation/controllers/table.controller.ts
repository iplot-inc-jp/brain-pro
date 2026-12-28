import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Inject,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { IsString, IsOptional, IsBoolean, IsNumber, IsArray, IsIn } from 'class-validator';
import {
  TABLE_REPOSITORY,
  ITableRepository,
  COLUMN_REPOSITORY,
  IColumnRepository,
  CRUD_MAPPING_REPOSITORY,
  ICrudMappingRepository,
  Table,
  Column,
  EntityNotFoundError,
  ValidationError,
} from '../../domain';
import { ColumnDataType } from '../../domain/entities/column.entity';
import { assertProjectReferences } from '../../application/use-cases/assert-project-references';
import {
  COLUMN_DATA_TYPES,
  parseColumnDataType,
  toColumnDataType,
} from '../../infrastructure/services/column-data-type';
import { parseCsv } from '../../infrastructure/services/csv';
import { v4 as uuid } from 'uuid';
import { PrismaService } from '../../infrastructure/persistence/prisma/prisma.service';
import { CurrentUser, CurrentUserPayload } from '../decorators';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { ProjectAccessService } from '../../infrastructure/services/project-access.service';

// DTOs
class CreateTableDto {
  @IsString()
  projectId: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  // 紐づく情報種別マスタ（共通マスタ基盤。任意）
  @IsOptional()
  @IsString()
  informationTypeId?: string | null;
}

class UpdateTableDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  // 紐づく情報種別マスタ（共通マスタ基盤。任意。null で解除）
  @IsOptional()
  @IsString()
  informationTypeId?: string | null;
}

class CreateColumnDto {
  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  dataType?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isPrimaryKey?: boolean;

  @IsOptional()
  @IsBoolean()
  isForeignKey?: boolean;

  @IsOptional()
  @IsBoolean()
  isNullable?: boolean;

  @IsOptional()
  @IsBoolean()
  isUnique?: boolean;

  @IsOptional()
  @IsString()
  defaultValue?: string;

  @IsOptional()
  @IsString()
  foreignKeyTable?: string;

  @IsOptional()
  @IsString()
  foreignKeyColumn?: string;

  @IsOptional()
  @IsNumber()
  order?: number;
}

// 渡された項目だけを更新する。null で未設定に戻す
class UpdateColumnDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  displayName?: string | null;

  @IsOptional()
  @IsString()
  dataType?: string;

  @IsOptional()
  @IsString()
  description?: string | null;

  @IsOptional()
  @IsBoolean()
  isPrimaryKey?: boolean;

  // false を渡すと参照先も外れる。参照先を渡せば自動で true になる
  @IsOptional()
  @IsBoolean()
  isForeignKey?: boolean;

  @IsOptional()
  @IsBoolean()
  isNullable?: boolean;

  @IsOptional()
  @IsBoolean()
  isUnique?: boolean;

  @IsOptional()
  @IsString()
  defaultValue?: string | null;

  @IsOptional()
  @IsString()
  foreignKeyTable?: string | null;

  @IsOptional()
  @IsString()
  foreignKeyColumn?: string | null;

  @IsOptional()
  @IsNumber()
  order?: number;
}

/** 入力されたデータ型（SQL の型名でもよい）を列挙値にする。分からない型は使える値を示して断る。 */
function requireDataType(value: string): ColumnDataType {
  const dataType = parseColumnDataType(value);
  if (!dataType) {
    throw new ValidationError(
      `データ型「${value}」には対応していません（使用できる値: ${COLUMN_DATA_TYPES.join(' / ')}）`,
    );
  }
  return dataType;
}

class CreateCrudMappingDto {
  @IsString()
  columnId: string;

  @IsIn(['CREATE', 'READ', 'UPDATE', 'DELETE'])
  operation: 'CREATE' | 'READ' | 'UPDATE' | 'DELETE';

  @IsString()
  roleId: string;

  @IsOptional()
  @IsString()
  flowId?: string;

  @IsOptional()
  @IsString()
  flowNodeId?: string;

  @IsOptional()
  @IsString()
  how?: string;

  @IsOptional()
  @IsString()
  condition?: string;

  @IsOptional()
  @IsString()
  description?: string;
}

// CSVインポートDTO
class ImportCsvDto {
  @IsString()
  projectId: string;

  @IsString()
  csv: string;
}

// CSVインポート結果
interface CsvImportResult {
  success: boolean;
  tablesCreated: number;
  columnsCreated: number;
  errors: string[];
}

@ApiTags('Tables')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('tables')
export class TableController {
  constructor(
    @Inject(TABLE_REPOSITORY)
    private readonly tableRepository: ITableRepository,
    @Inject(COLUMN_REPOSITORY)
    private readonly columnRepository: IColumnRepository,
    @Inject(CRUD_MAPPING_REPOSITORY)
    private readonly crudMappingRepository: ICrudMappingRepository,
    private readonly prisma: PrismaService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  /** projectId の edit 権限を強制 */
  private async assertProjectEdit(projectId: string, principal: CurrentUserPayload): Promise<void> {
    await this.projectAccess.assertPrincipalAccess(principal, projectId, 'edit');
  }

  /** projectId の view 権限を強制 */
  private async assertProjectView(projectId: string, principal: CurrentUserPayload): Promise<void> {
    await this.projectAccess.assertPrincipalAccess(principal, projectId, 'view');
  }

  /** tableId -> projectId を解決して edit 強制 */
  private async assertTableEdit(tableId: string, principal: CurrentUserPayload): Promise<void> {
    const row = await this.prisma.table.findUnique({
      where: { id: tableId },
      select: { projectId: true },
    });
    if (!row) throw new EntityNotFoundError('Table', tableId);
    await this.assertProjectEdit(row.projectId, principal);
  }

  /** tableId -> projectId を解決して view 強制 */
  private async assertTableView(tableId: string, principal: CurrentUserPayload): Promise<void> {
    const row = await this.prisma.table.findUnique({
      where: { id: tableId },
      select: { projectId: true },
    });
    if (!row) throw new EntityNotFoundError('Table', tableId);
    await this.assertProjectView(row.projectId, principal);
  }

  /** columnId -> table.projectId を解決して edit 強制。解決した projectId を返す */
  private async assertColumnEdit(columnId: string, principal: CurrentUserPayload): Promise<string> {
    const row = await this.prisma.column.findUnique({
      where: { id: columnId },
      select: { table: { select: { projectId: true } } },
    });
    if (!row) throw new EntityNotFoundError('Column', columnId);
    await this.assertProjectEdit(row.table.projectId, principal);
    return row.table.projectId;
  }

  /** columnId -> table.projectId を解決して view 強制 */
  private async assertColumnView(columnId: string, principal: CurrentUserPayload): Promise<void> {
    const row = await this.prisma.column.findUnique({
      where: { id: columnId },
      select: { table: { select: { projectId: true } } },
    });
    if (!row) throw new EntityNotFoundError('Column', columnId);
    await this.assertProjectView(row.table.projectId, principal);
  }

  /** crudMappingId -> column.table.projectId を解決して edit 強制 */
  private async assertCrudMappingEdit(mappingId: string, principal: CurrentUserPayload): Promise<void> {
    const row = await this.prisma.crudMapping.findUnique({
      where: { id: mappingId },
      select: { column: { select: { table: { select: { projectId: true } } } } },
    });
    if (!row) throw new EntityNotFoundError('CrudMapping', mappingId);
    await this.assertProjectEdit(row.column.table.projectId, principal);
  }

  @Get('project/:projectId')
  @ApiOperation({ summary: 'プロジェクトのテーブル一覧を取得' })
  @ApiQuery({
    name: 'include',
    required: false,
    enum: ['columns'],
    description: 'columns を指定すると、カラムと CRUD の登録も返す（CRUD表用）',
  })
  async getByProjectId(
    @Param('projectId') projectId: string,
    @Query('include') include?: string,
  ) {
    if (include === 'columns') {
      return this.prisma.table.findMany({
        where: { projectId },
        orderBy: { name: 'asc' },
        select: {
          id: true,
          projectId: true,
          name: true,
          displayName: true,
          description: true,
          tags: true,
          informationTypeId: true,
          createdAt: true,
          updatedAt: true,
          columns: {
            orderBy: { order: 'asc' },
            select: {
              id: true,
              name: true,
              displayName: true,
              order: true,
              crudMappings: {
                select: {
                  id: true,
                  operation: true,
                  roleId: true,
                  flowId: true,
                  flowNodeId: true,
                  how: true,
                },
              },
            },
          },
        },
      });
    }
    const tables = await this.tableRepository.findByProjectId(projectId);
    return tables.map((t) => this.toResponse(t));
  }

  @Get(':id')
  @ApiOperation({ summary: 'テーブル詳細を取得' })
  async getById(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    const table = await this.tableRepository.findById(id);
    if (!table) {
      throw new EntityNotFoundError('Table', id);
    }
    await this.assertProjectView(table.projectId, user);
    const columns = await this.columnRepository.findByTableId(id);
    return {
      ...this.toResponse(table),
      columns: columns.map((c) => this.columnToResponse(c)),
    };
  }

  @Post()
  @ApiOperation({ summary: 'テーブルを作成' })
  async create(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateTableDto,
  ) {
    await this.assertProjectEdit(dto.projectId, user);
    await assertProjectReferences(this.prisma, dto.projectId, [
      { informationTypeId: dto.informationTypeId },
    ]);
    const table = Table.create({
      id: uuid(),
      projectId: dto.projectId,
      name: dto.name,
      displayName: dto.displayName,
      description: dto.description,
      tags: dto.tags,
      informationTypeId: dto.informationTypeId,
    });
    const saved = await this.tableRepository.save(table);
    return this.toResponse(saved);
  }

  @Put(':id')
  @ApiOperation({ summary: 'テーブルを更新' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateTableDto,
  ) {
    const table = await this.tableRepository.findById(id);
    if (!table) {
      throw new EntityNotFoundError('Table', id);
    }
    await this.assertProjectEdit(table.projectId, user);
    await assertProjectReferences(this.prisma, table.projectId, [
      { informationTypeId: dto.informationTypeId },
    ]);
    if (dto.name) table.updateName(dto.name);
    if (dto.displayName !== undefined) table.updateDisplayName(dto.displayName);
    if (dto.description !== undefined) table.updateDescription(dto.description);
    if (dto.informationTypeId !== undefined) {
      table.updateInformationTypeId(dto.informationTypeId);
    }
    if (dto.tags) {
      // Clear and reset tags
      table.tags.forEach((t) => table.removeTag(t));
      dto.tags.forEach((t) => table.addTag(t));
    }
    const saved = await this.tableRepository.save(table);
    return this.toResponse(saved);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'テーブルを削除' })
  async delete(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertTableEdit(id, user);
    await this.tableRepository.delete(id);
    return { success: true };
  }

  // ========== Column Endpoints ==========

  @Get(':tableId/columns')
  @ApiOperation({ summary: 'カラム一覧を取得' })
  async getColumns(
    @CurrentUser() user: CurrentUserPayload,
    @Param('tableId') tableId: string,
  ) {
    await this.assertTableView(tableId, user);
    const columns = await this.columnRepository.findByTableId(tableId);
    return columns.map((c) => this.columnToResponse(c));
  }

  @Post(':tableId/columns')
  @ApiOperation({ summary: 'カラムを作成' })
  async createColumn(
    @CurrentUser() user: CurrentUserPayload,
    @Param('tableId') tableId: string,
    @Body() dto: CreateColumnDto,
  ) {
    await this.assertTableEdit(tableId, user);
    const column = Column.create({
      id: uuid(),
      tableId,
      name: dto.name,
      displayName: dto.displayName,
      dataType: dto.dataType ? requireDataType(dto.dataType) : 'STRING',
      description: dto.description,
      isPrimaryKey: dto.isPrimaryKey,
      isForeignKey: dto.isForeignKey,
      isNullable: dto.isNullable,
      isUnique: dto.isUnique,
      defaultValue: dto.defaultValue,
      foreignKeyTable: dto.foreignKeyTable,
      foreignKeyColumn: dto.foreignKeyColumn,
      order: dto.order,
    });
    const saved = await this.columnRepository.save(column);
    return this.columnToResponse(saved);
  }

  @Put(':tableId/columns/:columnId')
  @ApiOperation({ summary: 'カラムを更新（渡した項目のみ）' })
  async updateColumn(
    @CurrentUser() user: CurrentUserPayload,
    @Param('tableId') tableId: string,
    @Param('columnId') columnId: string,
    @Body() dto: UpdateColumnDto,
  ) {
    await this.assertColumnEdit(columnId, user);
    const column = await this.columnRepository.findById(columnId);
    if (!column || column.tableId !== tableId) {
      throw new EntityNotFoundError('Column', columnId);
    }
    if (dto.name !== undefined) column.updateName(dto.name);
    if (dto.displayName !== undefined) column.updateDisplayName(dto.displayName || null);
    if (dto.dataType) column.updateDataType(requireDataType(dto.dataType));
    if (dto.description !== undefined) column.updateDescription(dto.description || null);
    if (dto.isNullable !== undefined) column.updateNullable(dto.isNullable);
    // 主キーは NULL 不可になるので、NULL 可否より後に反映する
    if (dto.isPrimaryKey !== undefined) column.setAsPrimaryKey(dto.isPrimaryKey);
    if (dto.isUnique !== undefined) column.updateUnique(dto.isUnique);
    if (dto.defaultValue !== undefined) column.updateDefaultValue(dto.defaultValue);
    if (dto.isForeignKey === false) {
      column.setForeignKey(null, null);
    } else if (dto.foreignKeyTable !== undefined || dto.foreignKeyColumn !== undefined) {
      const { foreignKeyTable = column.foreignKeyTable, foreignKeyColumn = column.foreignKeyColumn } = dto;
      column.setForeignKey(foreignKeyTable || null, foreignKeyColumn || null);
    }
    if (dto.order !== undefined) column.updateOrder(dto.order);
    const saved = await this.columnRepository.save(column);
    return this.columnToResponse(saved);
  }

  @Delete(':tableId/columns/:columnId')
  @ApiOperation({ summary: 'カラムを削除' })
  async deleteColumn(
    @CurrentUser() user: CurrentUserPayload,
    @Param('columnId') columnId: string,
  ) {
    await this.assertColumnEdit(columnId, user);
    await this.columnRepository.delete(columnId);
    return { success: true };
  }

  // ========== CRUD Mapping Endpoints ==========

  @Get(':tableId/columns/:columnId/crud-mappings')
  @ApiOperation({ summary: 'カラムのCRUDマッピング一覧を取得' })
  async getCrudMappings(
    @CurrentUser() user: CurrentUserPayload,
    @Param('columnId') columnId: string,
  ) {
    await this.assertColumnView(columnId, user);
    const mappings = await this.crudMappingRepository.findByColumnId(columnId);
    return mappings.map((m) => ({
      id: m.id,
      columnId: m.columnId,
      operation: m.operation,
      roleId: m.roleId,
      flowId: m.flowId,
      flowNodeId: m.flowNodeId,
      how: m.how,
      condition: m.condition,
      description: m.description,
    }));
  }

  @Post('crud-mappings')
  @ApiOperation({ summary: 'CRUDマッピングを作成' })
  async createCrudMapping(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: CreateCrudMappingDto,
  ) {
    const projectId = await this.assertColumnEdit(dto.columnId, user);
    await assertProjectReferences(this.prisma, projectId, [
      { assigneeRoleId: dto.roleId, flowId: dto.flowId, flowNodeId: dto.flowNodeId },
    ]);
    const { CrudMapping } = await import('../../domain/entities/crud-mapping.entity');
    const mapping = CrudMapping.create({
      id: uuid(),
      columnId: dto.columnId,
      operation: dto.operation,
      roleId: dto.roleId,
      flowId: dto.flowId,
      flowNodeId: dto.flowNodeId,
      how: dto.how,
      condition: dto.condition,
      description: dto.description,
    });
    const saved = await this.crudMappingRepository.save(mapping);
    return {
      id: saved.id,
      columnId: saved.columnId,
      operation: saved.operation,
      roleId: saved.roleId,
      flowId: saved.flowId,
      flowNodeId: saved.flowNodeId,
      how: saved.how,
      condition: saved.condition,
      description: saved.description,
    };
  }

  @Delete('crud-mappings/:id')
  @ApiOperation({ summary: 'CRUDマッピングを削除' })
  async deleteCrudMapping(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
  ) {
    await this.assertCrudMappingEdit(id, user);
    await this.crudMappingRepository.delete(id);
    return { success: true };
  }

  // ========== CSV Import ==========

  @Post('import/csv')
  @ApiOperation({ summary: 'CSVからテーブルとカラムをインポート' })
  async importCsv(
    @CurrentUser() user: CurrentUserPayload,
    @Body() dto: ImportCsvDto,
  ): Promise<CsvImportResult> {
    await this.assertProjectEdit(dto.projectId, user);
    const errors: string[] = [];
    let tablesCreated = 0;
    let columnsCreated = 0;
    const tableMap = new Map<string, string>(); // tableName -> tableId

    try {
      // CSVをパース
      const [header, ...dataRows] = parseCsv(dto.csv);
      if (dataRows.length === 0) {
        return { success: false, tablesCreated: 0, columnsCreated: 0, errors: ['CSVにデータがありません'] };
      }

      // ヘッダー行を取得
      const headers = header.values;
      const requiredHeaders = ['table_name', 'column_name'];
      for (const required of requiredHeaders) {
        if (!headers.includes(required)) {
          return { success: false, tablesCreated: 0, columnsCreated: 0, errors: [`必須ヘッダー "${required}" がありません`] };
        }
      }

      // データ行を処理
      for (const { line, values } of dataRows) {
        const row: Record<string, string> = {};
        headers.forEach((h, idx) => {
          row[h] = values[idx] || '';
        });

        const tableName = row['table_name'];
        const columnName = row['column_name'];

        if (!tableName || !columnName) {
          errors.push(`行 ${line}: テーブル名またはカラム名が空です`);
          continue;
        }

        // テーブルが存在しない場合は作成
        if (!tableMap.has(tableName)) {
          try {
            // 既存テーブルを確認
            const existingTables = await this.tableRepository.findByProjectId(dto.projectId);
            const existing = existingTables.find((t) => t.name === tableName);
            
            if (existing) {
              tableMap.set(tableName, existing.id);
            } else {
              const table = Table.create({
                id: uuid(),
                projectId: dto.projectId,
                name: tableName,
                displayName: row['table_display_name'] || tableName,
                description: row['table_description'],
              });
              const saved = await this.tableRepository.save(table);
              tableMap.set(tableName, saved.id);
              tablesCreated++;
            }
          } catch (err) {
            errors.push(`行 ${line}: テーブル "${tableName}" の作成に失敗: ${err}`);
            continue;
          }
        }

        // カラムを作成
        const tableId = tableMap.get(tableName);
        if (!tableId) continue;

        try {
          // 既存カラムを確認
          const existingColumns = await this.columnRepository.findByTableId(tableId);
          const existingColumn = existingColumns.find((c) => c.name === columnName);
          
          if (!existingColumn) {
            const column = Column.create({
              id: uuid(),
              tableId,
              name: columnName,
              displayName: row['display_name'] || columnName,
              dataType: toColumnDataType(row['data_type']),
              description: row['description'],
              isPrimaryKey: row['is_primary_key']?.toLowerCase() === 'true',
              isForeignKey: row['is_foreign_key']?.toLowerCase() === 'true',
              isNullable: row['is_nullable']?.toLowerCase() !== 'false',
              isUnique: row['is_unique']?.toLowerCase() === 'true',
              defaultValue: row['default_value'],
              foreignKeyTable: row['foreign_key_table'],
              foreignKeyColumn: row['foreign_key_column'],
              order: existingColumns.length,
            });
            await this.columnRepository.save(column);
            columnsCreated++;
          }
        } catch (err) {
          errors.push(`行 ${line}: カラム "${columnName}" の作成に失敗: ${err}`);
        }
      }

      return {
        success: errors.length === 0,
        tablesCreated,
        columnsCreated,
        errors,
      };
    } catch (err) {
      return {
        success: false,
        tablesCreated,
        columnsCreated,
        errors: [...errors, `インポートエラー: ${err}`],
      };
    }
  }

  @Get('import/csv/template')
  @ApiOperation({ summary: 'CSVインポート用テンプレートを取得' })
  getCsvTemplate() {
    const template = `table_name,column_name,display_name,data_type,description,is_primary_key,is_foreign_key,is_nullable,is_unique,default_value,foreign_key_table,foreign_key_column
users,id,ユーザーID,UUID,ユーザーの一意識別子,true,false,false,true,,,
users,email,メールアドレス,STRING,ユーザーのメールアドレス,false,false,false,true,,,
users,name,名前,STRING,ユーザー名,false,false,true,false,,,
users,created_at,作成日時,DATETIME,レコード作成日時,false,false,false,false,,,
orders,id,注文ID,UUID,注文の一意識別子,true,false,false,true,,,
orders,user_id,ユーザーID,UUID,注文したユーザー,false,true,false,false,,users,id
orders,total_amount,合計金額,INTEGER,注文の合計金額,false,false,false,false,0,,`;

    return {
      template,
      headers: [
        'table_name',
        'column_name', 
        'display_name',
        'data_type',
        'description',
        'is_primary_key',
        'is_foreign_key',
        'is_nullable',
        'is_unique',
        'default_value',
        'foreign_key_table',
        'foreign_key_column',
      ],
      dataTypes: COLUMN_DATA_TYPES,
    };
  }

  private toResponse(table: Table) {
    return {
      id: table.id,
      projectId: table.projectId,
      name: table.name,
      displayName: table.displayName,
      description: table.description,
      tags: table.tags,
      informationTypeId: table.informationTypeId,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
    };
  }

  private columnToResponse(column: Column) {
    return {
      id: column.id,
      tableId: column.tableId,
      name: column.name,
      displayName: column.displayName,
      dataType: column.dataType,
      description: column.description,
      isPrimaryKey: column.isPrimaryKey,
      isForeignKey: column.isForeignKey,
      isNullable: column.isNullable,
      isUnique: column.isUnique,
      defaultValue: column.defaultValue,
      foreignKeyTable: column.foreignKeyTable,
      foreignKeyColumn: column.foreignKeyColumn,
      order: column.order,
      createdAt: column.createdAt,
      updatedAt: column.updatedAt,
    };
  }
}

