import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsString, ValidateIf } from 'class-validator';
import { parseTargets } from '../../infrastructure/operation-history/choose';
import { OperationHistoryService } from '../../infrastructure/operation-history/operation-history.service';
import { CurrentUser, type CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

const ON =
  '画面の範囲。カンマ区切り。図は FLOW:<id> / DFD:<id> / ISSUE_TREE:<id> / OBJECT_MAP / ER / KNOWLEDGE_GRAPH、' +
  '一覧は TASK / RISK / MEETING / MEETING_RECORD / ROLE / TABLE など。TASK:<タスクのid> のように書くと、その1件の操作だけになる';

class OperationRangeDto {
  @ApiProperty({ description: ON, example: 'TASK' })
  @IsString()
  on!: string;
}
class GoToOperationDto extends OperationRangeDto {
  @ApiProperty({ nullable: true, type: String, description: 'この操作をした直後の状態にする。null なら、履歴のいちばん前の状態' })
  @ValidateIf((dto: GoToOperationDto) => dto.operationId !== null)
  @IsString()
  operationId!: string | null;
}

/** 操作履歴。⌘Z（undo）・⌘⇧Z（redo）と、一覧から選んで戻す操作 */
@ApiTags('Operation History')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/operation-history')
export class OperationHistoryController {
  constructor(private readonly history: OperationHistoryService) {}

  @Get()
  @ApiOperation({ summary: '画面の操作履歴（新しい順、200件まで）と、次に戻す・やり直す操作' })
  @ApiQuery({ name: 'on', description: ON })
  list(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string, @Query('on') on: string) {
    return this.history.list({ projectId, targets: parseTargets(on) }, user.id);
  }

  @Post('undo')
  @HttpCode(200)
  @ApiOperation({ summary: '自分の直前の操作を1つ戻す。戻すものが無ければ restored は null' })
  undo(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string, @Body() dto: OperationRangeDto) {
    return this.step(user, projectId, dto.on, 'undo');
  }

  @Post('redo')
  @HttpCode(200)
  @ApiOperation({ summary: '自分が戻した操作を1つやり直す。やり直すものが無ければ restored は null' })
  redo(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string, @Body() dto: OperationRangeDto) {
    return this.step(user, projectId, dto.on, 'redo');
  }

  @Post('go-to')
  @HttpCode(200)
  @ApiOperation({ summary: '選んだ操作の直後の状態にする（あとの操作は、ほかの人の分も戻る）' })
  async goTo(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string, @Body() dto: GoToOperationDto) {
    const view = { projectId, targets: parseTargets(dto.on) };
    const restored = await this.history.goTo(view, user.id, dto.operationId);
    return { restored, ...(await this.history.list(view, user.id)) };
  }

  private async step(user: CurrentUserPayload, projectId: string, on: string, direction: 'undo' | 'redo') {
    const view = { projectId, targets: parseTargets(on) };
    const restored = await this.history.step(view, user.id, direction);
    return { restored, ...(await this.history.list(view, user.id)) };
  }
}
