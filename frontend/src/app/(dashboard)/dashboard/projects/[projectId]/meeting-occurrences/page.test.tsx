import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { pick } from '@/components/ui/pick-field.fixture';
import MeetingOccurrencesPage from './page';

const { nav, held, drafts } = vi.hoisted(() => ({ nav: { query: '' }, held: { none: false }, drafts: { list: [] as unknown[] } }));
vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useSearchParams: () => new URLSearchParams(nav.query) }));
vi.mock('@/components/google/GoogleShareGuide', () => ({ GoogleShareButton: () => null }));
vi.mock('@/lib/stakeholders', () => ({
  listMeetings: async () => [{ id: 'k1', name: '定例', stakeholderIds: ['s2', 's1'] }, { id: 'k2', name: '分科会', stakeholderIds: ['s1'] }],
  listStakeholders: async () => [{ id: 's1', name: '佐藤' }, { id: 's2', name: '田中' }],
}));
vi.mock('@/lib/meeting-occurrences', () => ({
  updateMeetingOccurrence: vi.fn(async () => ({})),
  listMeetingOccurrences: async () => held.none ? [] : [
    { id: 'm1', title: '第3回 定例会', heldAt: '2026-04-10T01:00:00.000Z', decisions: '・締め時間は16時', nextActions: '・見本を送る', minutes: '担当が足りない', hasTranscript: true },
  ],
}));
vi.mock('@/components/decisions/meeting-lines-dialog', () => ({
  MeetingLinesDialog: ({ mode, text, meeting }: { mode: string; text: string; meeting: { id: string } }) => <p>{`${meeting.id}/${mode}/${text}`}</p>,
}));

vi.mock('@/components/risks/risk-suggest-dialog', () => ({
  RiskSuggestDialog: ({ meeting }: { meeting: { id: string; title: string } }) => <p>{`リスク/${meeting.id}/${meeting.title}`}</p>,
}));

vi.mock('@/lib/meeting-tasks', () => ({ listTaskDrafts: vi.fn(async () => drafts.list) }));

vi.mock('@/components/meetings/meeting-task-dialog', () => ({
  MeetingTaskDialog: ({ meeting, stored, onReviewed }: { meeting: { id: string; title: string }; stored?: { status: string }; onReviewed: () => void }) => (
    <button type="button" onClick={onReviewed}>{`日程/${meeting.id}/${meeting.title}${stored ? `/${stored.status}` : ''}`}</button>
  ),
}));

vi.mock('@/components/meetings/OccurrenceDocuments', () => ({
  OccurrenceDocuments: ({ occurrenceId, meetingId }: { occurrenceId: string; meetingId: string | null }) => <p>{`資料/${occurrenceId}/${meetingId}`}</p>,
}));

vi.mock('@/components/meetings/MeetingTranscript', () => ({
  MeetingTranscript: ({ occurrenceId, hasTranscript, onDraft }: { occurrenceId: string | null; hasTranscript: boolean; onDraft: (t: string | null) => void }) => (
    <button type="button" onClick={() => onDraft('貼った全文')}>{`全文/${occurrenceId}/${hasTranscript}`}</button>
  ),
}));

const openMeeting = async (canEdit: boolean) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <MeetingOccurrencesPage />
    </ReadOnlyProvider>,
  );
  fireEvent.click(await screen.findByText('第3回 定例会'));
};
afterEach(() => {
  cleanup();
  nav.query = '';
  held.none = false;
  drafts.list = [];
});

it('会議がまだ無いときは、CRM とつなぐところへ行ける', async () => {
  held.none = true;
  render(<MeetingOccurrencesPage />);
  expect((await screen.findByRole('link', { name: 'CRMの顧客・案件を追加' })).getAttribute('href')).toBe('/dashboard/projects/p1/integrations#crm');
});

describe('実会議から決定の記録・タスクを作る', () => {
  it('決定事項とネクストアクションの文を、その会議の行として渡す', async () => {
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: '決定の記録に登録' }));
    expect(screen.getByText('m1/decision/・締め時間は16時')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'タスク化' }));
    expect(screen.getByText('m1/task/・見本を送る')).toBeTruthy();
  });

  it('議事録からリスクを拾える。直した文は、保存してから使う', async () => {
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: 'リスクを抽出' }));
    expect(screen.getByText('リスク/m1/第3回 定例会')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('担当が足りない'), { target: { value: '担当が足りない。急ぐ' } });
    expect((screen.getByRole('button', { name: 'リスクを抽出' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('AI でタスクと日程を作れる。ネクストアクションが空でも、議事録があれば使える。直した文は、保存してから使う', async () => {
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: 'AIでタスクと日程を作成' }));
    expect(screen.getByText('日程/m1/第3回 定例会')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('・見本を送る'), { target: { value: '' } });
    expect((screen.getByRole('button', { name: 'AIでタスクと日程を作成' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('閲覧だけの人には、作るボタンを出さない', async () => {
    await openMeeting(false);
    expect(screen.getByDisplayValue('・締め時間は16時')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /決定の記録に登録|タスク化|リスクを抽出|日程を作る/ })).toBeNull();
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

describe('出席者', () => {
  const chips = () => screen.queryAllByRole('button', { name: /を解除$/ }).map((b) => b.getAttribute('aria-label')?.replace('を解除', ''));
  const openNew = async () => {
    render(
      <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
        <MeetingOccurrencesPage />
      </ReadOnlyProvider>,
    );
    await screen.findByText('第3回 定例会');
    fireEvent.click(screen.getAllByRole('button', { name: '実会議を追加' })[0]);
  };

  it('会議帯を選ぶと、その会議のメンバーが入る。別の会議帯に変えると入れ替わる', async () => {
    await openNew();
    await pick('会議帯', '定例');
    await waitFor(() => expect(chips()).toEqual(['佐藤', '田中']));
    await pick('会議帯', '分科会');
    await waitFor(() => expect(chips()).toEqual(['佐藤']));
  });

  it('自分で直した出席者は、会議帯を変えても残す', async () => {
    await openNew();
    await pick('会議帯', '定例');
    await waitFor(() => expect(chips()).toEqual(['佐藤', '田中']));
    fireEvent.click(screen.getByRole('button', { name: '佐藤を解除' }));
    await pick('会議帯', '分科会');
    expect(chips()).toEqual(['田中']);
  });
});

describe('他の画面とのつながり', () => {
  it('ミーティングドキュメントから来たら、その会議を開く。閉じたら、また開き直さない', async () => {
    nav.query = 'id=m1';
    render(
      <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
        <MeetingOccurrencesPage />
      </ReadOnlyProvider>,
    );
    expect(await screen.findByDisplayValue('担当が足りない')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '閉じる' }));
    fireEvent.change(screen.getByLabelText('実会議をキーワードで検索'), { target: { value: '定例' } });
    await new Promise((r) => setTimeout(r, 400));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('会議を保存したら、サイドメニューの一覧にも知らせる', async () => {
    const changed = vi.fn();
    window.addEventListener('meeting-docs-changed', changed);
    await openMeeting(true);
    fireEvent.change(screen.getByDisplayValue('担当が足りない'), { target: { value: '直した' } });
    fireEvent.click(screen.getByRole('button', { name: /保存/ }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
    window.removeEventListener('meeting-docs-changed', changed);
  });
});

describe('全文（文字起こし）', () => {
  it('会議を開くと全文も出る。貼った全文は、画面の「保存」で一緒に入る', async () => {
    const { updateMeetingOccurrence } = await import('@/lib/meeting-occurrences');
    vi.mocked(updateMeetingOccurrence).mockClear();
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: '全文/m1/true' }));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(updateMeetingOccurrence).toHaveBeenCalledWith('m1', expect.objectContaining({ transcript: '貼った全文' })));
  });

  it('全文に触っていなければ、保存しても送らない', async () => {
    const { updateMeetingOccurrence } = await import('@/lib/meeting-occurrences');
    vi.mocked(updateMeetingOccurrence).mockClear();
    await openMeeting(true);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(updateMeetingOccurrence).toHaveBeenCalled());
    expect(vi.mocked(updateMeetingOccurrence).mock.calls[0][1]).not.toHaveProperty('transcript');
  });
});

describe('届いた会議のタスク候補', () => {
  const ready = { occurrenceId: 'm1', title: '第3回 定例会', heldAt: null, status: 'READY', count: 3, error: null };
  const show = (canEdit = true) =>
    render(
      <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
        <MeetingOccurrencesPage />
      </ReadOnlyProvider>,
    );

  it('会議の行に件数が出て、押すと候補だけが開く。確認を終えると消える', async () => {
    drafts.list = [ready];
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'タスク候補 3件' }));
    expect(screen.queryByRole('dialog')).toBeNull(); // 会議の編集は開かない
    drafts.list = [{ ...ready, status: 'DONE' }];
    fireEvent.click(screen.getByText('日程/m1/第3回 定例会/READY'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'タスク候補 3件' })).toBeNull());
  });

  it('作成中と、作成の失敗も分かる', async () => {
    drafts.list = [{ ...ready, status: 'PENDING', count: 0 }];
    show();
    expect(await screen.findByText('タスク候補を作成中')).toBeTruthy();
    cleanup();
    drafts.list = [{ ...ready, status: 'FAILED', count: 0, error: 'APIキーが無効です' }];
    show();
    expect((await screen.findByRole('button', { name: 'タスク候補の作成失敗' })).getAttribute('title')).toBe('APIキーが無効です');
  });

  it('候補の残っていない会議と、閲覧だけの人には出さない', async () => {
    drafts.list = [{ ...ready, count: 0 }];
    show();
    await screen.findByText('第3回 定例会');
    expect(screen.queryByText(/タスク候補/)).toBeNull();
    cleanup();
    drafts.list = [ready];
    show(false);
    await screen.findByText('第3回 定例会');
    expect(screen.queryByText(/タスク候補/)).toBeNull();
  });

  it('タスク管理から来たら、その会議の候補を開く', async () => {
    drafts.list = [ready];
    nav.query = 'tasks=m1';
    show();
    expect(await screen.findByText('日程/m1/第3回 定例会/READY')).toBeTruthy();
  });
});
