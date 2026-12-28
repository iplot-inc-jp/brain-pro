import { describe, expect, it } from 'vitest';
import {
  isPhaseNameTaken,
  nextPhaseName,
  type RoadmapPhase,
} from './roadmap-phases';

const phase = (id: string, name: string, legacyKey: string | null = null): RoadmapPhase => ({
  id,
  projectId: 'p',
  name,
  legacyKey,
  order: 0,
  period: null,
  budget: null,
  budgetNote: null,
  createdAt: '',
  updatedAt: '',
});

describe('nextPhaseName', () => {
  it('同名が無ければ「新フェーズ」', () => {
    expect(nextPhaseName([phase('1', '3ヶ月以内', 'Q')])).toBe('新フェーズ');
  });

  it('同名があれば番号を付けて重複を避ける', () => {
    expect(nextPhaseName([phase('1', '新フェーズ')])).toBe('新フェーズ2');
    expect(
      nextPhaseName([phase('1', '新フェーズ'), phase('2', '新フェーズ2')]),
    ).toBe('新フェーズ3');
  });
});

describe('isPhaseNameTaken', () => {
  const phases = [phase('1', '3ヶ月以内', 'Q'), phase('2', '1年以内')];

  it('他のフェーズの名前・旧キーと同じなら true', () => {
    expect(isPhaseNameTaken('1年以内', phases, '1')).toBe(true);
    expect(isPhaseNameTaken('Q', phases, '2')).toBe(true);
  });

  it('自分自身の名前は重複扱いしない', () => {
    expect(isPhaseNameTaken('1年以内', phases, '2')).toBe(false);
  });
});
