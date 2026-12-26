import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { RecordModal } from '@/components/records/record-modal';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './dialog';

const form = (size?: 'sm' | 'md' | 'lg') => (
  <Dialog open>
    <DialogContent size={size} aria-describedby={undefined}>
      <DialogHeader><DialogTitle>編集</DialogTitle></DialogHeader>
      <DialogFooter><button>保存</button></DialogFooter>
    </DialogContent>
  </Dialog>
);
const panel = () => screen.getByRole('dialog');

describe('ダイアログの大きさ', () => {
  beforeEach(() => localStorage.clear());

  it('文章を書くダイアログは広く開き、画面いっぱいにもできる。広げたことは次も覚えている', () => {
    const { unmount } = render(form('lg'));
    expect(panel()).toHaveClass('max-w-5xl');
    fireEvent.click(screen.getByRole('button', { name: '画面いっぱいに広げる' }));
    expect(panel()).toHaveAttribute('data-expanded');
    unmount();
    render(form('lg'));
    expect(panel()).toHaveAttribute('data-expanded');
    fireEvent.click(screen.getByRole('button', { name: '元の大きさに戻す' }));
    expect(panel()).not.toHaveAttribute('data-expanded');
  });

  it('短い確認のダイアログには、広げるボタンを出さない', () => {
    localStorage.setItem('dialog-expanded', '1');
    render(form('sm'));
    expect(panel()).not.toHaveAttribute('data-expanded');
    expect(screen.queryByRole('button', { name: /広げる|戻す/ })).toBeNull();
  });

  it('中身が長くても、保存ボタンの行は下に残る', () => {
    render(form('md'));
    expect(screen.getByText('保存').parentElement).toHaveClass('sticky', '-bottom-4');
  });

  it('記録の編集（議事録・決定・確認事項）も、同じように広げられる', () => {
    render(<RecordModal title="議事録" onClose={() => undefined} wide>本文</RecordModal>);
    expect(panel()).toHaveClass('max-w-5xl');
    fireEvent.click(screen.getByRole('button', { name: '画面いっぱいに広げる' }));
    expect(panel()).toHaveAttribute('data-expanded');
  });
});
