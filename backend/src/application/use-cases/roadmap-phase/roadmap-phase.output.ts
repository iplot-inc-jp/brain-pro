import { EntityAlreadyExistsError, RoadmapPhase } from '../../../domain';

export interface RoadmapPhaseOutput {
  id: string;
  projectId: string;
  name: string;
  legacyKey: string | null;
  order: number;
  period: string | null;
  /** 円 */
  budget: number | null;
  budgetNote: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export function toRoadmapPhaseOutput(roadmapPhase: RoadmapPhase): RoadmapPhaseOutput {
  return {
    id: roadmapPhase.id,
    projectId: roadmapPhase.projectId,
    name: roadmapPhase.name,
    legacyKey: roadmapPhase.legacyKey,
    order: roadmapPhase.order,
    period: roadmapPhase.period,
    budget: roadmapPhase.budget,
    budgetNote: roadmapPhase.budgetNote,
    createdAt: roadmapPhase.createdAt,
    updatedAt: roadmapPhase.updatedAt,
  };
}

/**
 * 同名のフェーズを拒否する。
 * GAP・打ち手の割当は旧キー（legacyKey）または名前で列を探すため、
 * 重なるとカードが意図しない方の列に入ってしまう。
 */
export function assertPhaseNameAvailable(
  name: string,
  phases: RoadmapPhase[],
  selfId?: string,
): void {
  const trimmed = name.trim();
  const taken = phases.some(
    (p) => p.id !== selfId && (p.name === trimmed || p.legacyKey === trimmed),
  );
  if (taken) throw new EntityAlreadyExistsError('RoadmapPhase', 'name', trimmed);
}
