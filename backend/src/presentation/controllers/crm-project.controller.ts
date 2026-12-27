import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseEnumPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  CRM_LINK_KINDS,
  CrmCandidate,
  CrmLinkKind,
  CrmLinkResult,
  CrmProjectService,
  CrmProjectStatus,
} from '../../infrastructure/crm-inbox/crm-project.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

export class SearchCrmDto {
  @ApiPropertyOptional({ description: 'お客様か案件の名前の一部。空なら、動きの新しい順' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class LinkCrmDto {
  @ApiProperty({ enum: CRM_LINK_KINDS, description: 'customer=お客様（案件にプロジェクトがあるもの以外すべて） / deal=案件（お客様より優先）' })
  @IsIn(CRM_LINK_KINDS)
  kind!: CrmLinkKind;

  @ApiProperty({ description: 'CRM の ID（candidates の externalId）' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  externalId!: string;

  @ApiProperty({ description: '名前（candidates の name。CRM にあるかを確かめるのに使う）' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  name!: string;
}

const KIND = new ParseEnumPipe(Object.fromEntries(CRM_LINK_KINDS.map((kind) => [kind, kind])));

/**
 * プロジェクトの側から、CRM のお客様・案件を入れる。
 * 使えるのは会社の管理者と、このプロジェクトのメンバー（本人が CRM で見られるものだけ）。細かい権限はサービスで確かめる。
 */
@ApiTags('CRM受信箱')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/crm')
export class CrmProjectController {
  constructor(private readonly crm: CrmProjectService) {}

  @Get()
  @ApiOperation({ summary: 'このプロジェクトに入れてある CRM のお客様・案件と、入っている件数' })
  status(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string): Promise<CrmProjectStatus> {
    return this.crm.status(user, projectId);
  }

  @Get('candidates')
  @ApiOperation({ summary: '入れられるお客様と案件を探す（会社の管理者はすべて。メンバーは、本人が CRM で見られるものだけ）' })
  candidates(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Query() { q }: SearchCrmDto,
  ): Promise<{ items: CrmCandidate[]; notice: string | null }> {
    return this.crm.candidates(user, projectId, q ?? '');
  }

  @Post('links')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'お客様か案件を、このプロジェクトに入れる（それまでに届いた分も、これから届く分も入る）' })
  link(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string, @Body() dto: LinkCrmDto): Promise<CrmLinkResult> {
    return this.crm.link(user, projectId, dto);
  }

  @Delete('links/:kind/:id')
  @ApiOperation({ summary: 'お客様か案件を、このプロジェクトから外す（入っていたチャットと議事録も外れる）' })
  unlink(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('kind', KIND) kind: CrmLinkKind,
    @Param('id') id: string,
  ): Promise<CrmLinkResult> {
    return this.crm.unlink(user, projectId, kind, id);
  }

  @Post('links/:kind/:id/past')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '入れてあるお客様・案件の、この1年のチャットと議事録を CRM から取り寄せる（二重にはならない）' })
  past(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('kind', KIND) kind: CrmLinkKind,
    @Param('id') id: string,
  ): Promise<{ projectId: string; queued: number }> {
    return this.crm.fetchPast(user, projectId, kind, id);
  }

  @Post('resume')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '写し終えていないもの（unfinished）を続きから写す' })
  resume(@Param('projectId') projectId: string): Promise<Omit<CrmLinkResult, 'id'>> {
    return this.crm.resume(projectId);
  }
}
