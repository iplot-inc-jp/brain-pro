import { Body, Controller, Get, HttpCode, HttpStatus, Logger, Param, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import {
  MeetingTaskDraftDetail,
  MeetingTaskDraftsUseCase,
  MeetingTaskDraftSummary,
} from '../../application/use-cases/task/meeting-task-drafts.use-case';
import { MeetingTaskDraftQueue } from '../../infrastructure/services/meeting-task-draft-queue.service';
import { CurrentUser, CurrentUserPayload } from '../decorators/current-user.decorator';
import { ProjectScopedAccess } from '../decorators/project-scoped-access.decorator';
import { ProjectAccessGuard } from '../guards/project-access.guard';

export class FinishMeetingTaskDraftDto {
  @ApiProperty({ description: 'true=確認済みにする（登録した・見送った） / false=確認待ちに戻す' })
  @IsBoolean()
  done!: boolean;
}

/** 届いた会議から自動で作ったタスクの候補。登録は、ふつうのタスクの作成・更新で行う。 */
@ApiTags('Tasks')
@ApiBearerAuth()
@ProjectScopedAccess()
@UseGuards(ProjectAccessGuard)
@Controller('projects/:projectId/meeting-task-drafts')
export class MeetingTaskDraftController {
  private readonly logger = new Logger(MeetingTaskDraftController.name);

  constructor(
    private readonly drafts: MeetingTaskDraftsUseCase,
    private readonly queue: MeetingTaskDraftQueue,
  ) {}

  @Get()
  @ApiOperation({
    summary: '届いた会議から自動で作ったタスク候補の一覧（会議ごとの件数と状態）',
    description:
      'CRM から届いた会議は、議事録・決定事項・ネクストアクションから、AI が日程つきのタスク候補を自動で作る。status は PENDING（作成中）/ READY（確認待ち）/ FAILED（作成できなかった。error に理由）/ DONE（確認済み）。count は、まだ登録していない件数。',
  })
  async list(@CurrentUser() user: CurrentUserPayload, @Param('projectId') projectId: string): Promise<MeetingTaskDraftSummary[]> {
    await this.queue.resume(projectId).catch((error: Error) => this.logger.error(error.message));
    return this.drafts.list({ userId: user.id, projectId });
  }

  @Get(':occurrenceId')
  @ApiOperation({
    summary: '1つの会議のタスク候補（中身は suggest-from-meeting の戻り値と同じ）',
    description: '候補を作ったあとに登録・削除・完了・日程の変更があったものは除き、日程の問題（warnings）はいまの全体の日程で見直して返す。AI は使わない。',
  })
  get(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('occurrenceId') occurrenceId: string,
  ): Promise<MeetingTaskDraftDetail> {
    return this.drafts.get({ userId: user.id, projectId, occurrenceId });
  }

  @Patch(':occurrenceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'タスク候補を確認済みにする・確認待ちに戻す（候補は消えない）' })
  finish(
    @CurrentUser() user: CurrentUserPayload,
    @Param('projectId') projectId: string,
    @Param('occurrenceId') occurrenceId: string,
    @Body() { done }: FinishMeetingTaskDraftDto,
  ): Promise<void> {
    return this.drafts.finish({ userId: user.id, projectId, occurrenceId, done });
  }
}
