import { Injectable, Logger } from '@nestjs/common';
import { EntityNotFoundError, ValidationError } from '../../../domain';
import { ClaudeService } from '../../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../../infrastructure/services/company-key.service';
import { knownSection, readKnown, splitKnown, type KnownMatch } from '../../../infrastructure/known-items/known-items';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { GetRiskCategoriesUseCase } from '../risk-category/get-risk-categories.use-case';
import { askTwice, requireApiKey } from './ask-ai';
import { collectRiskSigns, riskSignLine } from './risk-signs';
import {
  collectRiskEvidence,
  meetingEvidence,
  personLabel,
  toEvidence,
  toRiskSuggestions,
  type RiskEvidence,
  type RiskSuggestion,
} from './risk-suggestion';

const DEFAULT_COUNT = 8;
const MAX_COUNT = 15;

export interface SuggestRisksInput {
  userId: string;
  projectId: string;
  /** 特に見てほしいこと */
  focus?: string | null;
  /** 候補の上限（既定 8、最大 15） */
  count?: number;
  /** 指定すると、この会議の記録（議事録・決定・宿題）だけを読む */
  meetingOccurrenceId?: string | null;
  /** 貼り付けた議事録。登録していない会議のときに使う */
  meetingText?: string | null;
}

export interface SuggestRisksOutput {
  suggestions: RiskSuggestion[];
  /** 記録から見つかったが、もう登録されて進んでいるもの・人が前に削除したもの */
  known: KnownMatch[];
  /** 読んだ記録の件数（画面ごと） */
  sources: Array<{ label: string; count: number }>;
}

/**
 * プロジェクトの記録を AI に読ませ、まだ登録されていないリスクの候補を返す。登録済み・削除済みと同じものは分けて返す。
 * 登録はしない（人が選んだものだけを、リスクの作成 API で登録する）。
 */
@Injectable()
export class SuggestRisksUseCase {
  private readonly logger = new Logger(SuggestRisksUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly riskCategories: GetRiskCategoriesUseCase,
    private readonly claude: ClaudeService,
    private readonly companyKeys: CompanyKeyService,
  ) {}

  async execute({
    userId, projectId, focus, count, meetingOccurrenceId, meetingText,
  }: SuggestRisksInput): Promise<SuggestRisksOutput> {
    // 会社の参加者かどうかも、ここで確かめる
    const categories = await this.riskCategories.execute({ userId, projectId });

    const [evidence, registered, stakeholders] = await Promise.all([
      meetingOccurrenceId || meetingText?.trim()
        ? this.readMeeting(projectId, meetingOccurrenceId, meetingText)
        : this.readProject(projectId),
      readKnown(this.prisma, 'risk', { projectId }),
      this.prisma.stakeholder.findMany({
        where: { projectId },
        select: { id: true, name: true, affiliation: true, role: true },
        orderBy: { order: 'asc' },
        take: 60,
      }),
    ]);
    const apiKey = await requireApiKey(this.companyKeys, projectId, userId);
    const limit = Math.max(1, Math.min(MAX_COUNT, Math.trunc(count ?? DEFAULT_COUNT)));
    const people = stakeholders.map((person, i) => ({ ...person, ref: `P${i + 1}` }));
    const ask = async () => {
      const raw = await this.claude.suggestRisks(
        {
          evidence,
          known: knownSection('リスク', registered),
          categories: categories.map((c) => c.name),
          people: people.map((p) => `${p.ref} ${personLabel(p)}`),
          focus: focus?.trim() || null,
          count: limit,
        },
        apiKey,
        { projectId, area: 'OTHER', userId },
      );
      const { fresh, known } = splitKnown(raw, registered, (item) => (item as { event?: unknown } | null)?.event);
      return { suggestions: toRiskSuggestions(fresh, { evidence, categories, people, count: limit }), known };
    };

    const sources = new Map<string, number>();
    for (const { label } of evidence) sources.set(label, (sources.get(label) ?? 0) + 1);
    return {
      ...(await askTwice(ask, this.logger)),
      sources: Array.from(sources, ([label, n]) => ({ label, count: n })),
    };
  }

  private async readProject(projectId: string): Promise<RiskEvidence[]> {
    const [records, signs] = await Promise.all([
      collectRiskEvidence(this.prisma, projectId),
      collectRiskSigns(this.prisma, projectId),
    ]);
    if (records.length === 0) {
      throw new ValidationError(
        '抽出に使用する記録がまだありません。背景・目的、制約条件、確認事項、タスクなどを先に登録するか、「質問から抽出」をお使いください。',
      );
    }
    // 件数や偏りは AI が数え間違えやすいので、点検の結果も渡す
    const found = [
      ...records.map((e) => [e.source, e.text] as const),
      ...signs.map((sign) => ['SIGN', riskSignLine(sign)] as const),
    ];
    return toEvidence(found);
  }

  private async readMeeting(
    projectId: string,
    id: string | null | undefined,
    pasted: string | null | undefined,
  ): Promise<RiskEvidence[]> {
    const meeting = id
      ? await this.prisma.meetingOccurrence.findFirst({
          where: { id, projectId },
          select: { agenda: true, minutes: true, transcript: true, decisions: true, nextActions: true },
        })
      : { agenda: null, minutes: pasted ?? null, decisions: null, nextActions: null };
    if (!meeting) throw new EntityNotFoundError('MeetingOccurrence', id ?? '');
    const evidence = meetingEvidence(meeting);
    if (evidence.length === 0) {
      throw new ValidationError('この会議の記録には、まだ文章がありません。議事録や決定事項を入力してから、お試しください。');
    }
    return evidence;
  }
}
