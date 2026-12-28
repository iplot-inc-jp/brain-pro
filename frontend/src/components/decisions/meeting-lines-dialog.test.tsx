import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeetingLinesDialog } from './meeting-lines-dialog';

const decisionApi = vi.hoisted(() => ({ list: vi.fn(), createMany: vi.fn() }));
const tasksApi = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn() }));
vi.mock('@/lib/decisions', () => ({ decisionApi }));
vi.mock('@/lib/tasks', () => ({ tasksApi }));

const meeting = { id: 'm1', title: '第3回 定例会', heldAt: '2026-04-10T10:00' };
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('議事録の行を変える', () => {
  it('決定事項: 選んだ行だけを、会議と行番号つきで決定の記録にする。作成済みの行は選べない', async () => {
    decisionApi.list.mockResolvedValue([{ meetingOccurrenceId: 'm1', title: '返品は電話で受ける' }, { meetingOccurrenceId: 'm2', title: '締め時間は16時' }]);
    decisionApi.createMany.mockResolvedValue([]);
    render(<MeetingLinesDialog mode="decision" projectId="p1" meeting={meeting} text={'・締め時間は16時\n・返品は電話で受ける\n・保留のこと'} onClose={() => {}} />);
    await screen.findByText('登録済み');
    fireEvent.click(screen.getByLabelText('「保留のこと」を選択'));
    fireEvent.change(screen.getByPlaceholderText('例：山田'), { target: { value: '山田' } });
    fireEvent.click(screen.getByRole('button', { name: '1 件を決定の記録に登録' }));
    await screen.findByText(/1 件を登録しました/);
    expect(decisionApi.createMany).toHaveBeenCalledWith('p1', [
      {
        title: '締め時間は16時', decidedBy: '山田', decidedAt: '2026-04-10', meetingOccurrenceId: 'm1',
        source: { title: '第3回 定例会', date: '2026-04-10', place: '決定事項 1行目' }, confidence: 'CONFIRMED',
      },
    ]);
  });

  it('ネクストアクション: 担当と期限を読んでタスクにする。途中で失敗したら、残りだけやり直せる', async () => {
    tasksApi.list.mockResolvedValue({ tasks: [], dependencies: [] });
    tasksApi.create.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('通信できません')).mockResolvedValue({});
    render(<MeetingLinesDialog mode="task" projectId="p1" meeting={meeting} text={'・見本を送る（担当：山田、期限：4/20）\n・帳票を直す'} onClose={() => {}} />);
    await waitFor(() => expect((screen.getByRole('button', { name: '2 件をタスクに登録' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: '2 件をタスクに登録' }));
    expect((await screen.findByRole('alert')).textContent).toContain('通信できません');
    expect(tasksApi.create).toHaveBeenNthCalledWith(1, 'p1', {
      title: '見本を送る', assigneeName: '山田', dueDate: '2026-04-20', description: '「第3回 定例会」（2026-04-10）のネクストアクションから',
    });
    fireEvent.click(await screen.findByRole('button', { name: '1 件をタスクに登録' }));
    await screen.findByText(/2 件を登録しました/);
    expect(tasksApi.create).toHaveBeenCalledTimes(3);
  });
});
