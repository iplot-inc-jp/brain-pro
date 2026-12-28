import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { warningsOf } from '@/lib/io';
import { ExportImportButton } from './ExportImportButton';

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/ui/use-toast', () => ({ useToast: () => ({ toast }) }));

afterEach(() => {
  cleanup();
  toast.mockClear();
});

describe('warningsOf', () => {
  it('取り込み結果の注意を取り出す', () => {
    expect(warningsOf({ warnings: ['a', '', 1] })).toEqual(['a']);
    expect(warningsOf({ project: {}, import: { warnings: ['b'] } })).toEqual(['b']);
    expect(warningsOf({ counts: {} })).toEqual([]);
    expect(warningsOf(undefined)).toEqual([]);
  });
});

async function importWith(result: unknown) {
  const onDone = vi.fn();
  const { container } = render(
    <ExportImportButton
      label="タスク"
      fileBaseName="t"
      canEdit
      getExport={async () => ({})}
      onImport={async () => result}
      onDone={onDone}
    />,
  );
  const file = new File(['{}'], 't.json', { type: 'application/json' });
  file.text = async () => '{}';
  fireEvent.change(container.querySelector('input[type=file]')!, { target: { files: [file] } });
  fireEvent.click(await screen.findByText('置換で取込'));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
}

describe('ExportImportButton', () => {
  it('注意があれば、閉じるまで一覧を表示する', async () => {
    await importWith({ counts: {}, warnings: ['タスク: 1 件を飛ばしました'] });
    expect(await screen.findByText('タスク: 1 件を飛ばしました')).toBeTruthy();
    expect(toast).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('閉じる'));
    await waitFor(() => expect(screen.queryByText('タスク: 1 件を飛ばしました')).toBeNull());
  });

  it('注意が無ければ成功のトーストだけを出す', async () => {
    await importWith({ counts: {}, warnings: [] });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'タスクをインポートしました' }));
  });
});
