import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import * as stakeholders from '@/lib/stakeholders';
import { MeetingReportBoard } from './meeting-report-board';

vi.mock('@/lib/stakeholders', async (original) => ({
  ...((await original()) as object),
  listMeetings: vi.fn(),
  listStakeholders: vi.fn(),
  setMeetingStakeholders: vi.fn(),
  updateMeeting: vi.fn(),
  reportCalendarsApi: { list: vi.fn().mockResolvedValue([]), update: vi.fn() },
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
  await pick('追加する対象ステークホルダー', '鈴木');
  await waitFor(() => expect(api.setMeetingStakeholders.mock.calls).toEqual([['m1', ['s1', 's2']]]));
  expect(openPicker('追加する対象ステークホルダー').queryAllByRole('option')).toHaveLength(0);
});

it('議事録担当と意思決定者は、ステークホルダーから選ぶとすぐ保存する', async () => {
  api.updateMeeting.mockResolvedValue({} as never);
  render(<MeetingReportBoard projectId="p1" />);
  await screen.findByDisplayValue('定例');
  await pick('議事録担当', '鈴木');
  await waitFor(() => expect(api.updateMeeting).toHaveBeenLastCalledWith('m1', { minutesOwner: '鈴木' }));
  await pick('意思決定者', '佐藤');
  await waitFor(() => expect(api.updateMeeting).toHaveBeenLastCalledWith('m1', { decisionMaker: '佐藤' }));
});

it('報告する相手は、選んでも書いてもよい。登録のある人は、その人に結ぶ', async () => {
  vi.mocked(api.reportCalendarsApi.list).mockResolvedValue([{ id: 'r1', stakeholderId: null, reportTo: null, meetingId: null }] as never);
  render(<MeetingReportBoard projectId="p1" />);
  await screen.findByDisplayValue('定例');
  await pick('報告対象', '鈴木');
  await waitFor(() => expect(api.reportCalendarsApi.update).toHaveBeenLastCalledWith('r1', { stakeholderId: 's2', reportTo: null }));
  const list = openPicker('報告対象');
  fireEvent.change(list.getByRole('combobox'), { target: { value: '本部長' } });
  fireEvent.click(list.getByRole('option', { name: /「本部長」/ }));
  await waitFor(() => expect(api.reportCalendarsApi.update).toHaveBeenLastCalledWith('r1', { stakeholderId: null, reportTo: '本部長' }));
});
