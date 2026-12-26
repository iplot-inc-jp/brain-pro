import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { pick } from '@/components/ui/pick-field.fixture';
import { LinkedTobeList } from './LinkedTobeList';

const flows = [
  { id: 'a1', name: '受注（現状）', kind: 'ASIS' as const },
  { id: 'a2', name: '出荷（現状）', kind: 'ASIS' as const },
  { id: 't1', name: '受注 自動化', kind: 'TOBE' as const, asisFlowId: 'a1' },
  { id: 't2', name: '受注 外部委託', kind: 'TOBE' as const, asisFlowId: 'a1' },
  { id: 't3', name: '出荷 改善', kind: 'TOBE' as const, asisFlowId: 'a2' },
  { id: 't4', name: '新サービス', kind: 'TOBE' as const, asisFlowId: null },
];

describe('LinkedTobeList（ASIS カードの対応TOBE）', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const setup = () => {
    const onLink = vi.fn();
    render(<LinkedTobeList projectId="p1" asisFlowId="a1" flows={flows} onLink={onLink} />);
    return onLink;
  };

  it('紐づいている TOBE をすべて、比較への導線つきで出す', () => {
    setup();
    expect(screen.getByText('受注 自動化')).toBeTruthy();
    expect(screen.getByText('受注 外部委託')).toBeTruthy();
    expect(screen.getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/projects/p1/flows/compare?asis=a1&tobe=t1',
      '/dashboard/projects/p1/flows/compare?asis=a1&tobe=t2',
    ]);
  });

  it('1 件だけ外せる（ほかの紐づけには触らない）', () => {
    const onLink = setup();
    fireEvent.click(screen.getByRole('button', { name: '「受注 外部委託」との対応を外す' }));
    expect(onLink.mock.calls).toEqual([['t2', null]]);
  });

  it('追加しても、いまの紐づけは外さない', async () => {
    const onLink = setup();
    await pick('対応するTOBE', '新サービス');
    expect(onLink.mock.calls).toEqual([['t4', 'a1']]);
  });

  it('ほかの ASIS に対応している TOBE は、付け替えてよいか確かめてから', async () => {
    const onLink = setup();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    await pick('対応するTOBE', /出荷 改善.*「出荷（現状）」に対応中/);
    expect(confirm.mock.calls[0][0]).toContain('出荷（現状）');
    expect(onLink).not.toHaveBeenCalled();
    await pick('対応するTOBE', /出荷 改善/);
    expect(onLink.mock.calls).toEqual([['t3', 'a1']]);
  });
});
