import { Injectable, Logger } from '@nestjs/common';
import { ClaudeService } from '../../../infrastructure/services/claude.service';
import { CompanyKeyService } from '../../../infrastructure/services/company-key.service';
import { PrismaService } from '../../../infrastructure/persistence/prisma/prisma.service';
import { GetRiskCategoriesUseCase } from '../risk-category/get-risk-categories.use-case';
import { askTwice, requireApiKey } from './ask-ai';
import { asScore, asStrategy, asText, collectRiskEvidence, personLabel, withoutRefs } from './risk-suggestion';

const MAX_RISKS = 20;
/** AI に1回で聞く件数。多いと返事に時間がかかり、やり直しが制限時間に間に合わなくなる */
const RISKS_PER_ASK = 10;

const FIELDS = {
  id: true, event: true, riskType: true, probabilityScore: true, impactScore: true, strategy: true,
  responsePlan: true, countermeasure: true, contingencyPlan: true, trigger: true,
  ownerStakeholderId: true, owner: true, note: true, deadline: true,
} as const;

export interface RiskFillPatch {
  probabilityScore?: number;
  impactScore?: number;
  strategy?: string;
  responsePlan?: string;
  contingencyPlan?: string;
  trigger?: string;
  ownerStakeholderId?: string;
}

export interface FillRisksOutput {
  /** リスクごとの案。いま空欄の項目だけが入る */
  fills: Array<{ riskId: string; reason: string | null; patch: RiskFillPatch }>;
  /** 1回で送りきれなかった件数 */
  remaining: number;
}

type RiskRow = { [K in keyof typeof FIELDS]: K extends 'id' ? string : K extends 'probabilityScore' | 'impactScore' ? number | null : string | null };

const planOf = (risk: RiskRow) => risk.responsePlan?.trim() || risk.countermeasure?.trim() || '';
const unscored = (risk: RiskRow) => risk.probabilityScore === null || risk.impactScore === null;
const needsFill = (risk: RiskRow) =>
  !!risk.event?.trim() && (unscored(risk) || !risk.strategy?.trim() || !planOf(risk));

/** 登録済みのリスクの空欄（大きさ・対応のしかた・対応策など）に、AI が案を出す。保存はしない。 */
@Injectable()
export class FillRisksUseCase {
  private readonly logger = new Logger(FillRisksUseCase.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly riskCategories: GetRiskCategoriesUseCase,
    private readonly claude: ClaudeService,
    private readonly companyKeys: CompanyKeyService,
  ) {}

  async execute({ userId, projectId }: { userId: string; projectId: string }): Promise<FillRisksOutput> {
    // 会社の参加者かどうかを、ここで確かめる
    await this.riskCategories.execute({ userId, projectId });
    const rows: RiskRow[] = await this.prisma.risk.findMany({
      where: { projectId, OR: [{ lifecycle: null }, { lifecycle: { not: 'CLOSED' } }] },
      select: FIELDS,
      orderBy: { order: 'asc' },
    });
    const blank = rows.filter(needsFill);
    if (blank.length === 0) return { fills: [], remaining: 0 };

    const apiKey = await requireApiKey(this.companyKeys, projectId, userId);
    const [evidence, stakeholders] = await Promise.all([
      collectRiskEvidence(this.prisma, projectId),
      this.prisma.stakeholder.findMany({
        where: { projectId },
        select: { id: true, name: true, affiliation: true, role: true },
        orderBy: { order: 'asc' },
        take: 60,
      }),
    ]);
    const targets = blank.slice(0, MAX_RISKS);
    const people = stakeholders.map((person, i) => ({ ...person, ref: `P${i + 1}` }));
    const readable = (value: unknown) => withoutRefs(asText(value), evidence, people);
    const askFor = async (group: RiskRow[]) => {
      const replies = await askTwice(
        () =>
          this.claude.fillRisks(
            {
              evidence,
              risks: group.map((risk, i) => `R${i + 1} ${describe(risk)}`),
              people: people.map((p) => `${p.ref} ${personLabel(p)}`),
            },
            apiKey,
            { projectId, area: 'OTHER', userId },
          ),
        this.logger,
      );
      return group.flatMap((risk, i) => {
        const reply = replies.find(
          (r): r is Record<string, unknown> => !!r && typeof r === 'object' && (r as { risk?: unknown }).risk === `R${i + 1}`,
        );
        if (!reply) return [];
        const patch = toPatch(risk, reply, readable, (ref) => people.find((p) => p.ref === ref)?.id);
        return Object.keys(patch).length ? [{ riskId: risk.id, reason: readable(reply.reason), patch }] : [];
      });
    };
    const groups: RiskRow[][] = [];
    for (let i = 0; i < targets.length; i += RISKS_PER_ASK) groups.push(targets.slice(i, i + RISKS_PER_ASK));
    const fills = (await Promise.all(groups.map(askFor))).flat();
    return { fills, remaining: blank.length - targets.length };
  }
}

function describe(risk: RiskRow): string {
  const known = [
    ['向き', risk.riskType === 'OPPORTUNITY' ? '良い影響' : null],
    ['起きやすさ', risk.probabilityScore],
    ['影響', risk.impactScore],
    ['対応のしかた', risk.strategy],
    ['対応策', planOf(risk)],
    ['担当', risk.owner],
    ['期限', risk.deadline],
    ['備考', risk.note?.slice(0, 300)],
  ].filter(([, value]) => value);
  return [risk.event?.trim(), ...known.map(([label, value]) => `${label}: ${value}`)].join(' / ').replace(/\s+/g, ' ');
}

/** いま空欄の項目だけに、使える値だけを入れる。 */
function toPatch(
  risk: RiskRow,
  reply: Record<string, unknown>,
  readable: (value: unknown) => string | null,
  personId: (ref: string) => string | undefined,
): RiskFillPatch {
  const patch: RiskFillPatch = {};
  const [probability, impact] = [asScore(reply.probability), asScore(reply.impact)];
  if (unscored(risk) && probability && impact) {
    // 片方だけ人が付けていたら、その値は残す
    patch.probabilityScore = risk.probabilityScore ?? probability;
    patch.impactScore = risk.impactScore ?? impact;
  }
  const strategy = asStrategy(reply.strategy, risk.riskType === 'OPPORTUNITY' ? 'OPPORTUNITY' : 'THREAT');
  if (!risk.strategy?.trim() && strategy) patch.strategy = strategy;
  const plan = readable(reply.responsePlan);
  if (!planOf(risk) && plan) patch.responsePlan = plan;
  for (const key of ['contingencyPlan', 'trigger'] as const) {
    const text = readable(reply[key]);
    if (!risk[key]?.trim() && text) patch[key] = text;
  }
  const owner = personId(asText(reply.owner) ?? '');
  if (!risk.ownerStakeholderId && !risk.owner?.trim() && owner) patch.ownerStakeholderId = owner;
  return patch;
}
