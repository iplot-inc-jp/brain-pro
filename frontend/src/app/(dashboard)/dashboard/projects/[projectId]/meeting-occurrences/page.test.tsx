import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import MeetingOccurrencesPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/google/GoogleShareGuide', () => ({ GoogleShareGuide: () => null }));
vi.mock('@/lib/stakeholders', () => ({ listMeetings: async () => [] }));
vi.mock('@/lib/meeting-occurrences', () => ({
  listMeetingOccurrences: async () => [
    { id: 'm1', title: '第3回 定例会', heldAt: '2026-04-10T01:00:00.000Z', decisions: '・締め時間は16時', nextActions: '・見本を送る', minutes: '担当が足りない' },
  ],
}));
vi.mock('@/components/decisions/meeting-lines-dialog', () => ({
  MeetingLinesDialog: ({ mode, text, meeting }: { mode: string; text: string; meeting: { id: string } }) => <p>{`${meeting.id}/${mode}/${text}`}</p>,
}));

vi.mock('@/components/risks/risk-suggest-dialog', () => ({
  RiskSuggestDialog: ({ meeting }: { meeting: { id: string; title: string } }) => <p>{`リスク/${meeting.id}/${meeting.title}`}</p>,
}));

vi.mock('@/components/meetings/OccurrenceDocuments', () => ({
  OccurrenceDocuments: ({ occurrenceId, meetingId }: { occurrenceId: string; meetingId: string | null }) => <p>{`資料/${occurrenceId}/${meetingId}`}</p>,
}));

const openMeeting = async (canEdit: boolean) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <MeetingOccurrencesPage />
    </ReadOnlyProvider>,
  );
  fireEvent.click(await screen.findByText('第3回 定例会'));
};
afterEach(cleanup);

describe('実会議から決定の記録・タスクを作る', () => {
  it('決定事項とネクストアクションの文を、その会議の行として渡す', async () => {
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: '決定の記録にする' }));
    expect(screen.getByText('m1/decision/・締め時間は16時')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'タスクにする' }));
    expect(screen.getByText('m1/task/・見本を送る')).toBeTruthy();
  });

  it('議事録からリスクを拾える。直した文は、保存してから使う', async () => {
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: 'リスクを拾う' }));
    expect(screen.getByText('リスク/m1/第3回 定例会')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('担当が足りない'), { target: { value: '担当が足りない。急ぐ' } });
    expect((screen.getByRole('button', { name: 'リスクを拾う' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('閲覧だけの人には、作るボタンを出さない', async () => {
    await openMeeting(false);
    expect(screen.getByDisplayValue('・締め時間は16時')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /決定の記録にする|タスクにする|リスクを拾う/ })).toBeNull();
  });

  it('開いた会議の中に、その回の資料を出す', async () => {
    await openMeeting(true);
    expect(screen.getByText('資料/m1/null')).toBeTruthy();
  });

  it('書きかけのまま閉じようとしたら、確かめてから閉じる', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await openMeeting(true);
    fireEvent.change(screen.getByDisplayValue('担当が足りない'), { target: { value: '書きかけ' } });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue('書きかけ')).toBeTruthy();
    ask.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    ask.mockRestore();
  });
});
