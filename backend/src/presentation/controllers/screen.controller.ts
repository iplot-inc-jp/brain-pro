import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, ValidateIf } from 'class-validator';
import type { Response } from 'express';
import { CONFIDENCES, SCREEN_STATUSES, ScreenStatusValue, toText } from '../../domain';
import {
  ProjectAccessService,
  RequiredAccess,
} from '../../infrastructure/services/project-access.service';
import { ScreenService } from '../../infrastructure/services/screen.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';
import { decodeUploadFilename } from './upload-filename.util';

const UPLOAD_OPTIONS = { limits: { fileSize: 4 * 1024 * 1024 } }; // Vercel のボディ上限（約 4.5MB）
/** SVG は中にスクリプトを書けるため受け付けない。 */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const strings = { required: false, type: [String] };

class ScreenDto {
  @ApiPropertyOptional({ description: '画面 ID（例: S-01）。案件の中で重ねられない。省くと次の番号' })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  code?: string;

  @ApiPropertyOptional({ description: '画面名' })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: '画面の URL・パス', nullable: true })
  @IsOptional()
  @IsString()
  path?: string | null;

  @ApiPropertyOptional({ description: '目的（何のための画面か）', nullable: true })
  @IsOptional()
  @IsString()
  purpose?: string | null;

  @ApiPropertyOptional({ enum: SCREEN_STATUSES, description: '予定 / 設計済み / 実装済み' })
  @ValidateIf((_, v) => v !== undefined)
  @IsIn(SCREEN_STATUSES as unknown as string[])
  status?: ScreenStatusValue;

  @ApiPropertyOptional({ ...strings, description: '使う人（ロールの名前）' })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsString({ each: true })
  roleNames?: string[];

  @ApiPropertyOptional({
    description: '項目 [{ name, type, required, description }]',
    type: 'array',
    items: { type: 'object' },
  })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsObject({ each: true })
  items?: Record<string, unknown>[];

  @ApiPropertyOptional({
    description: '操作 [{ name, description }]',
    type: 'array',
    items: { type: 'object' },
  })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsObject({ each: true })
  actions?: Record<string, unknown>[];

  @ApiPropertyOptional({ ...strings, description: '決まりごと' })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsString({ each: true })
  rules?: string[];

  @ApiPropertyOptional({ ...strings, description: '決まっていないこと' })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsString({ each: true })
  openQuestions?: string[];

  @ApiPropertyOptional({ ...strings, description: '関係する要求の番号' })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsString({ each: true })
  requirementCodes?: string[];

  @ApiPropertyOptional({ ...strings, description: '関係する業務フローの名前' })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsString({ each: true })
  flowNames?: string[];

  @ApiPropertyOptional({ ...strings, description: '使う表（データカタログの表の名前）' })
  @ValidateIf((_, v) => v !== undefined)
  @IsArray()
  @IsString({ each: true })
  tableNames?: string[];

  @ApiPropertyOptional({ description: '取り込み元の番号', nullable: true })
  @IsOptional()
  @IsString()
  externalRef?: string | null;

  @ApiPropertyOptional({ description: '出どころ { title, date, place }', nullable: true, type: Object })
  @IsOptional()
  @IsObject()
  source?: Record<string, unknown> | null;

  @ApiPropertyOptional({ enum: CONFIDENCES, nullable: true, description: '確認済み / 仮説 / 要確認' })
  @IsOptional()
  @IsIn(CONFIDENCES as unknown as string[])
  confidence?: string | null;

  @ApiPropertyOptional({ description: '並び順' })
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  order?: number;
}

class UpdateScreenImageDto {
  @ApiPropertyOptional({ description: '画像の説明', nullable: true })
  @IsOptional()
  @IsString()
  caption?: string | null;

  @ApiPropertyOptional({ description: '並び順' })
  @ValidateIf((_, v) => v !== undefined)
  @IsInt()
  order?: number;

  @ApiPropertyOptional({ description: '付け替える先の画面' })
  @ValidateIf((_, v) => v !== undefined)
  @IsString()
  screenId?: string;
}

@ApiTags('画面一覧')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/screens')
export class ProjectScreenController {
  constructor(private readonly screens: ScreenService) {}

  @Get()
  @ApiOperation({ summary: '画面一覧（仕様と画像つき）' })
  list(@Param('projectId') projectId: string) {
    return this.screens.list(projectId);
  }

  @Get('link-options')
  @ApiOperation({ summary: '画面から結べるロール・要求・業務フロー・表' })
  linkOptions(@Param('projectId') projectId: string) {
    return this.screens.linkOptions(projectId);
  }

  @Post()
  @ApiOperation({ summary: '画面を追加' })
  create(@Param('projectId') projectId: string, @Body() dto: ScreenDto) {
    if (!toText(dto.name)) throw new BadRequestException('画面名を入力してください');
    return this.screens.create(projectId, dto);
  }
}

@ApiTags('画面一覧')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/screen-images')
export class ProjectScreenImageController {
  constructor(private readonly screens: ScreenService) {}

  @Post()
  @ApiOperation({ summary: '画面に画像を付ける（file と screenId を送る。1枚 4MB まで）' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', UPLOAD_OPTIONS))
  upload(
    @Param('projectId') projectId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: { screenId?: string; caption?: string },
  ) {
    if (!file) throw new BadRequestException('画像ファイルがありません');
    if (!IMAGE_TYPES.includes(file.mimetype)) {
      throw new BadRequestException('PNG・JPEG・WebP・GIF の画像を選択してください');
    }
    if (!body.screenId) throw new BadRequestException('画像の対象画面を選択してください');
    return this.screens.addImage(
      projectId,
      body.screenId,
      {
        filename: decodeUploadFilename(file.originalname || 'image'),
        mimeType: file.mimetype,
        buffer: file.buffer,
      },
      toText(body.caption),
    );
  }
}

@ApiTags('画面一覧')
@ApiBearerAuth()
@Controller('screens')
export class ScreenByIdController {
  constructor(
    private readonly screens: ScreenService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: '画面1つの仕様と画像' })
  async get(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.assertAccess(user, id, 'view');
    return this.screens.get(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: '画面の仕様を直す（送った項目だけ）' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: ScreenDto,
  ) {
    await this.assertAccess(user, id, 'edit');
    return this.screens.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '画面を削除（画像の登録も消える）' })
  async remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.assertAccess(user, id, 'edit');
    await this.screens.remove(id);
  }

  private async assertAccess(user: CurrentUserPayload, id: string, required: RequiredAccess) {
    await this.projectAccess.assertPrincipalAccess(user, await this.screens.projectIdOf(id), required);
  }
}

@ApiTags('画面一覧')
@ApiBearerAuth()
@Controller('screen-images')
export class ScreenImageByIdController {
  constructor(
    private readonly screens: ScreenService,
    private readonly projectAccess: ProjectAccessService,
  ) {}

  @Get(':id/file')
  @ApiOperation({ summary: '画像の本体' })
  async file(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const image = await this.load(user, id, 'view');
    const content = await this.screens.imageContent(image);
    if ('redirect' in content) {
      res.redirect(content.redirect);
      return;
    }
    res.setHeader('Content-Type', image.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.end(content.bytes);
  }

  @Patch(':id')
  @ApiOperation({ summary: '画像の説明・並び順・付ける画面を直す' })
  async update(
    @CurrentUser() user: CurrentUserPayload,
    @Param('id') id: string,
    @Body() dto: UpdateScreenImageDto,
  ) {
    return this.screens.updateImage(await this.load(user, id, 'edit'), dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: '画像を外す' })
  async remove(@CurrentUser() user: CurrentUserPayload, @Param('id') id: string) {
    await this.load(user, id, 'edit');
    await this.screens.removeImage(id);
  }

  private async load(user: CurrentUserPayload, id: string, required: RequiredAccess) {
    const image = await this.screens.findImage(id);
    await this.projectAccess.assertPrincipalAccess(user, image.projectId, required);
    return image;
  }
}
