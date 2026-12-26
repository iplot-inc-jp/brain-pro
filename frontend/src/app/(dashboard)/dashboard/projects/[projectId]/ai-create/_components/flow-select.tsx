'use client';

/** 業務フローを選ぶ欄。ASIS を先に、TOBE を後に並べる。 */

import { PickField } from '@/components/ui/pick-field';
import { flowOptions } from '@/lib/pick-options';
import type { BusinessFlowItem } from './types';

export function FlowSelect({
  flows,
  value,
  onChange,
  emptyLabel,
  className = 'max-w-md',
}: {
  flows: BusinessFlowItem[];
  value: string;
  onChange: (flowId: string) => void;
  /** 渡したときだけ、選ばないこともできる（例: 「指定なし」）。 */
  emptyLabel?: string;
  className?: string;
}) {
  return (
    <PickField
      label="業務フロー"
      options={flowOptions(flows)}
      value={value}
      onChange={onChange}
      emptyLabel={emptyLabel}
      placeholder="フローを選択…"
      className={className}
    />
  );
}
