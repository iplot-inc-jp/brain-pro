import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import * as stakeholders from '@/lib/stakeholders';
import { MeetingReportBoard } from './meeting-report-board';

vi.mock('@/lib/stakeholders', async (original) => ({
  ...((await original()) as object),
  listMeetings: vi.fn(),
  listStakeholders: vi.fn(),
  setMeetingStakeholders: vi.fn(),
  reportCalendarsApi: { list: vi.fn().mockResolvedValue([]) },
}));

const api = vi.mocked(stakeholders);

beforeEach(() => {
  api.listMeetings.mockResolvedValue([{ id: 'm1', name: '定例', stakeholderIds: ['s1'] }] as never);
  api.listStakeholders.mockResolvedValue([{ id: 's1', name: '佐藤' }, { id: 's2', name: '鈴木' }] as never);
  api.setMeetingStakeholders.mockResolvedValue(undefined as never);
});

it('会議の対象に足すと、今の人を残して保存する。入っている人は候補に出ない', async () => {
  render(<MeetingReportBoard projectId="p1" />);
  await screen.findByDisplayValue('定例');
  await pick('足す対象ステークホルダー', '鈴木');
  await waitFor(() => expect(api.setMeetingStakeholders.mock.calls).toEqual([['m1', ['s1', 's2']]]));
  expect(openPicker('足す対象ステークホルダー').queryAllByRole('option')).toHaveLength(0);
});
