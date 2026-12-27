import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MeetingTranscript } from './MeetingTranscript';

const { get, update } = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
vi.mock('@/lib/meeting-occurrences', () => ({ getMeetingOccurrence: get, updateMeetingOccurrence: update }));

const FULL = '[00:01] はじめます\n[00:05] A: 在庫の話です\n[00:09] B: 在庫は夜に数えます';
beforeEach(() => {
  get.mockReset().mockResolvedValue({ transcript: FULL });
  update.mockReset().mockResolvedValue({ hasTranscript: true });
  Element.prototype.scrollIntoView = vi.fn();
});
const show = (props: Partial<Parameters<typeof MeetingTranscript>[0]> = {}) =>
  render(<MeetingTranscript occurrenceId="o1" hasTranscript canEdit {...props} />);

describe('会議の全文', () => {
  it('開くと全文を読み込み、時刻と話者つきで全部の行を出す', async () => {
    show();
    expect(await screen.findByText('はじめます')).toBeInTheDocument();
    expect(screen.getByText('在庫は夜に数えます')).toBeInTheDocument();
    expect(screen.getByText('00:09')).toBeInTheDocument();
    expect(screen.getByText('3行・52文字')).toBeInTheDocument();
  });

  it('言葉を探すと、件数が出て、次の場所へ動ける', async () => {
    show();
    await screen.findByText('はじめます');
    await userEvent.type(screen.getByRole('searchbox', { name: '全文から探す' }), '在庫');
    expect(await screen.findByText('1 / 2')).toBeInTheDocument();
    expect(screen.getAllByText('在庫', { selector: 'mark' })).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: '次' }));
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
  });

  it('まだないときは、貼り付けて入れられる', async () => {
    const onSaved = vi.fn();
    show({ hasTranscript: false, onSaved });
    expect(get).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '貼り付けて入れる' }));
    await userEvent.type(screen.getByRole('textbox', { name: '全文' }), '話した全部');
    await userEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(update).toHaveBeenCalledWith('o1', { transcript: '話した全部' });
    expect(await screen.findByText('話した全部')).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledWith(true);
  });

  it('文字のファイルを選ぶと中身が入り、確かめてから保存する', async () => {
    show({ hasTranscript: false });
    await userEvent.upload(screen.getByLabelText('全文のファイルを選ぶ'), new File(['[00:01] ファイルの話'], 'a.txt', { type: 'text/plain' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '全文' })).toHaveValue('[00:01] ファイルの話'));
    expect(update).not.toHaveBeenCalled();
  });

  it('見るだけの人には、直すボタンを出さない', async () => {
    show({ canEdit: false });
    await screen.findByText('はじめます');
    expect(screen.queryByRole('button', { name: /直す|入れる/ })).toBeNull();
  });

  it('読めなかったら理由を出し、もう一度読める', async () => {
    get.mockRejectedValueOnce(new Error('通信が切れました'));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent('通信が切れました');
    await userEvent.click(screen.getByRole('button', { name: 'もう一度読む' }));
    expect(await screen.findByText('はじめます')).toBeInTheDocument();
  });

  it('画面の側で保存するときは、書いた文を渡すだけにする', async () => {
    const onDraft = vi.fn();
    show({ occurrenceId: null, hasTranscript: false, onDraft });
    await userEvent.click(screen.getByRole('button', { name: '貼り付けて入れる' }));
    await userEvent.type(screen.getByRole('textbox', { name: '全文' }), '話');
    expect(onDraft).toHaveBeenLastCalledWith('話');
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(onDraft).toHaveBeenLastCalledWith(null);
  });
});
