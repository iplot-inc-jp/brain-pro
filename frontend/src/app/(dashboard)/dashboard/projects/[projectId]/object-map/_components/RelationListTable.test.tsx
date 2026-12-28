import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { openPicker, pick } from '@/components/ui/pick-field.fixture';
import type { DataObjectDto, ObjectRelationDto } from '@/lib/data-objects';
import { RelationListTable } from './RelationListTable';

const objects = ['顧客', '商談', '案件'].map((name, i) => ({ id: `o${i + 1}`, name })) as unknown as DataObjectDto[];
const relation = { id: 'r1', sourceObjectId: 'o1', targetObjectId: 'o2', cardinality: 'ONE_TO_MANY', label: null } as unknown as ObjectRelationDto;

describe('RelationListTable', () => {
  it('先のオブジェクトは選ぶとすぐ保存し、元と同じものは選べない', async () => {
    const onUpdate = vi.fn();
    render(<RelationListTable objects={objects} relations={[relation]} onCreate={vi.fn()} onUpdate={onUpdate} onDelete={vi.fn()} />);
    expect(openPicker('接続先のオブジェクト').getByRole('option', { name: /顧客/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('option', { name: /案件/ }));
    expect(onUpdate.mock.calls).toEqual([['r1', { targetObjectId: 'o3' }]]);
    await pick('接続元のオブジェクト', /案件/);
    expect(onUpdate).toHaveBeenLastCalledWith('r1', { sourceObjectId: 'o3' });
  });
});
