import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import type { RoadmapPhase } from '@/lib/roadmap-phases';
import { PhasePlan, phasePlanText } from './phase-plan-table';

const phase = (id: string, over: Partial<RoadmapPhase> = {}): RoadmapPhase => ({
  id, projectId: 'p1', name: id, legacyKey: null, order: 0, period: null, budget: null, budgetNote: null, createdAt: '', updatedAt: '', ...over,
});
beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }))));

it('列の見出しに出す、時期と予算の1行。どちらも無ければ空', () => {
  expect(phasePlanText(phase('a', { period: '2026/04〜2026/06', budget: 18_000_000 }))).toBe('2026/04〜2026/06　1,800万円');
  expect(phasePlanText(phase('a', { budget: 0 }))).toBe('0円');
  expect(phasePlanText(phase('a'))).toBe('');
});

it('「時期・予算」を押すと、フェーズごとの表が開く', async () => {
  const user = userEvent.setup();
  render(
    <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
      <PhasePlan phases={[phase('1年以内', { budget: 1_000_000 }), phase('3年以内', { budget: 500_000 })]} onSaved={() => {}} />
    </ReadOnlyProvider>,
  );
  const button = screen.getByRole('button', { name: /時期・予算/ });
  expect(button).toHaveTextContent('合計150万円');
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('grid')).toBeNull();
  await user.click(button);
  expect(within(screen.getByRole('grid', { name: 'フェーズの時期と予算' })).getAllByRole('row')).toHaveLength(4);
});
