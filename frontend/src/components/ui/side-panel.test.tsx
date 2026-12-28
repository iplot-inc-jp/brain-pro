import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { SidePanel } from './side-panel';

it('右側に開き、その分だけ本文を狭める。閉じたら元の幅に戻す', async () => {
  const onClose = vi.fn();
  const { unmount } = render(<SidePanel label="判定者" onClose={onClose}>中身</SidePanel>);
  const panel = screen.getByRole('dialog', { name: '判定者' });
  // ⌘Z は、パネルを開いたままでも効く（操作履歴が見る印）
  expect(panel).toHaveAttribute('data-side-panel');
  expect(document.documentElement.style.getPropertyValue('--side-panel')).toMatch(/px$/);
  await userEvent.click(screen.getByRole('button', { name: '閉じる' }));
  expect(onClose).toHaveBeenCalled();
  unmount();
  expect(document.documentElement.style.getPropertyValue('--side-panel')).toBe('');
});
