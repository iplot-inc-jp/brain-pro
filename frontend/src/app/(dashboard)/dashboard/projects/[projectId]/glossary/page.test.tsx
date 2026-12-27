import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import { glossaryTermApi, systemApi } from '@/lib/masters';
import GlossaryPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/read-only-context', () => ({ useReadOnly: () => ({ canEdit: true, readOnly: false }) }));

const term = { id: 't1', name: '得意先', category: '営業', termCode: null, definition: null, sourceOfTruth: null, status: 'DRAFT', mappings: [] };

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(glossaryTermApi, 'list').mockResolvedValue([term] as never);
  vi.spyOn(systemApi, 'list').mockResolvedValue([{ id: 'y1', name: '倉庫システム', kind: 'PERIPHERAL' }] as never);
});

it('カテゴリは、選んでも新しく書いてもすぐ保存し、「なし」で空に戻せる', async () => {
  const update = vi.spyOn(glossaryTermApi, 'update').mockResolvedValue({} as never);
  render(<GlossaryPage />);
  await screen.findByDisplayValue('得意先');
  await pick('カテゴリ', '在庫');
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { category: '在庫' }));
  fireEvent.change(openPicker('カテゴリ').getByRole('combobox'), { target: { value: '規格' } });
  fireEvent.click(screen.getByRole('option', { name: /規格/ }));
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { category: '規格' }));
  await pick('カテゴリ', '（なし）');
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { category: null }));
});

it('どこを信じるかは、システムのマスタから選べる', async () => {
  const update = vi.spyOn(glossaryTermApi, 'update').mockResolvedValue({} as never);
  render(<GlossaryPage />);
  await screen.findByDisplayValue('得意先');
  await pick('正', /倉庫システム/);
  await waitFor(() => expect(update).toHaveBeenLastCalledWith('t1', { sourceOfTruth: '倉庫システム' }));
});
