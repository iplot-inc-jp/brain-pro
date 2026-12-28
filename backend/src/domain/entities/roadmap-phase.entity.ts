import { BaseEntity } from './base.entity';
import { ValidationError } from '../errors';

/** 時期・予算（円）・内訳。省略=変えない、null・空文字=空にする。 */
export interface RoadmapPhasePlan {
  period?: string | null;
  budget?: number | null;
  budgetNote?: string | null;
}

export interface CreateRoadmapPhaseProps extends RoadmapPhasePlan {
  projectId: string;
  name: string;
  legacyKey?: string | null;
  order?: number;
}

export interface ReconstructRoadmapPhaseProps {
  id: string;
  projectId: string;
  name: string;
  legacyKey: string | null;
  order: number;
  period: string | null;
  budget: number | null;
  budgetNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * ロードマップフェーズエンティティ
 * ロードマップ（カンバン）の列マスタ。プロジェクトごとに追加・改名・並べ替え可能。
 * legacyKey は旧固定3フェーズ（'Q'|'P2'|'P3'）との互換キーで、作成後は変更不可。
 */
export class RoadmapPhase extends BaseEntity {
  private readonly _projectId: string;
  private _name: string;
  private readonly _legacyKey: string | null;
  private _order: number;
  private _period: string | null = null;
  private _budget: number | null = null;
  private _budgetNote: string | null = null;

  private constructor(
    id: string,
    projectId: string,
    name: string,
    legacyKey: string | null,
    order: number,
    createdAt: Date,
    updatedAt: Date,
  ) {
    super(id, createdAt, updatedAt);
    this._projectId = projectId;
    this._name = name;
    this._legacyKey = legacyKey;
    this._order = order;
  }

  static create(props: CreateRoadmapPhaseProps, id: string): RoadmapPhase {
    if (!props.projectId) {
      throw new ValidationError('Project ID is required');
    }
    const name = props.name?.trim();
    if (!name || name.length < 1) {
      throw new ValidationError('Roadmap phase name is required');
    }
    if (name.length > 200) {
      throw new ValidationError('Roadmap phase name must be at most 200 characters');
    }
    const now = new Date();
    const phase = new RoadmapPhase(
      id,
      props.projectId,
      name,
      props.legacyKey ?? null,
      props.order ?? 0,
      now,
      now,
    );
    phase.plan(props);
    return phase;
  }

  static reconstruct(props: ReconstructRoadmapPhaseProps): RoadmapPhase {
    const phase = new RoadmapPhase(
      props.id,
      props.projectId,
      props.name,
      props.legacyKey,
      props.order,
      props.createdAt,
      props.updatedAt,
    );
    phase.plan(props);
    return phase;
  }

  // ========== ビジネスロジック ==========

  private plan({ period, budget, budgetNote }: RoadmapPhasePlan): void {
    if (budget != null && !(Number.isFinite(budget) && budget >= 0)) {
      throw new ValidationError('予算は、0以上の金額（円）で入力してください');
    }
    if (period !== undefined) this._period = period?.trim() || null;
    if (budget !== undefined) this._budget = budget;
    if (budgetNote !== undefined) this._budgetNote = budgetNote?.trim() || null;
  }

  update(props: { name?: string; order?: number } & RoadmapPhasePlan): void {
    if (props.name !== undefined) {
      const trimmed = props.name?.trim();
      if (!trimmed || trimmed.length < 1) {
        throw new ValidationError('Roadmap phase name is required');
      }
      if (trimmed.length > 200) {
        throw new ValidationError('Roadmap phase name must be at most 200 characters');
      }
      this._name = trimmed;
    }
    if (props.order !== undefined) {
      this._order = props.order;
    }
    this.plan(props);
    this.touch();
  }

  // ========== Getter ==========

  get projectId(): string {
    return this._projectId;
  }

  get name(): string {
    return this._name;
  }

  get legacyKey(): string | null {
    return this._legacyKey;
  }

  get order(): number {
    return this._order;
  }

  get period(): string | null {
    return this._period;
  }

  get budget(): number | null {
    return this._budget;
  }

  get budgetNote(): string | null {
    return this._budgetNote;
  }
}
