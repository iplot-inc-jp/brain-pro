'use client';

import { useMemo } from 'react';
import type { Stakeholder } from '@/lib/stakeholders';
import { normalizeSide, sideMeta } from '@/lib/stakeholders';
import { UserAvatar } from '@/components/ui/user-avatar';
import { PickField, type PickOption } from './pick-field';

/**
 * 担当者を選ぶ欄。タスクの担当者は名前の文字列（Task.assigneeName）で持つので、
 * 受け渡すのも名前（id ではない）。登録のない人の名前も、書いて入れられる。
 */
interface StakeholderPickerProps {
  stakeholders: Stakeholder[];
  /** 現在の担当者名。'' は未設定。 */
  value: string;
  onChange: (name: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}

export function StakeholderPicker({
  stakeholders,
  value,
  onChange,
  placeholder = '担当者を選択',
  disabled = false,
  className = '',
}: StakeholderPickerProps) {
  const options = useMemo(() => {
    const byName = new Map<string, PickOption>();
    stakeholders.forEach((s) => {
      if (byName.has(s.name)) return;
      const side = sideMeta[normalizeSide(s.side)];
      byName.set(s.name, {
        value: s.name,
        label: s.name,
        sub: [s.affiliation, s.role].filter(Boolean).join(' / ') || null,
        icon: <UserAvatar name={s.name} size={22} />,
        trailing: <span className={`shrink-0 rounded border px-1 text-[10px] leading-4 ${side.badge}`}>{side.short}</span>,
      });
    });
    return Array.from(byName.values());
  }, [stakeholders]);

  return (
    <PickField
      label="担当者"
      options={options}
      value={value}
      onChange={onChange}
      emptyLabel="（未設定）"
      placeholder={placeholder}
      allowNew
      disabled={disabled}
      className={`min-h-9 ${className}`}
    />
  );
}
