import { render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { TaskDraftLink } from './TaskDraftLink';

const { drafts } = vi.hoisted(() => ({ drafts: { list: [] as unknown[] } }));
vi.mock('@/lib/meeting-tasks', () => ({ listTaskDrafts: async () => drafts.list }));
const ready = (occurrenceId: string, count: number, status = 'READY') => ({ occurrenceId, title: occurrenceId, heldAt: null, status, count, error: null });
const show = (canEdit = true) =>
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <TaskDraftLink projectId="p1" />
    </ReadOnlyProvider>,
  );
afterEach(() => vi.restoreAllMocks());

it('確認待ちの候補の合計を出す。会議が1つなら、その候補を直接開く', async () => {
  drafts.list = [ready('m1', 3), ready('m2', 9, 'DONE')];
  show();
  expect((await screen.findByRole('link', { name: '会議のタスク候補 3件' })).getAttribute('href')).toBe('/dashboard/projects/p1/meeting-occurrences?tasks=m1');
});

it('会議が複数なら、会議の一覧を開く', async () => {
  drafts.list = [ready('m1', 3), ready('m2', 2)];
  show();
  expect((await screen.findByRole('link', { name: '会議のタスク候補 5件' })).getAttribute('href')).toBe('/dashboard/projects/p1/meeting-occurrences');
});

it('候補が無いとき・閲覧だけの人には、何も出さない', async () => {
  drafts.list = [ready('m1', 0)];
  const { container, unmount } = show();
  await new Promise((r) => setTimeout(r, 20));
  expect(container.textContent).toBe('');
  unmount();
  drafts.list = [ready('m1', 3)];
  const viewer = show(false);
  await new Promise((r) => setTimeout(r, 20));
  expect(viewer.container.textContent).toBe('');
});
