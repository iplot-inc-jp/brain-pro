'use client';

import { NAME_SOURCES, splitNames } from '@/lib/pick-options';
import { PickField, PickManyField } from './pick-field';

interface Props {
  projectId: string;
  /** どのマスタから選ぶか */
  from: keyof typeof NAME_SOURCES;
  label: string;
  value: string | null | undefined;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

/**
 * マスタの名前を1つ選ぶ欄。名前の文字のまま持つので、登録のないものも書いて入れられる。
 * マスタの名前を変えると、サーバー側でここも変わる（backend の operation-history/names.ts）。
 */
export function NameField({ projectId, from, value, emptyLabel = '（未設定）', ...rest }: Props & { emptyLabel?: string }) {
  return <PickField {...rest} options={() => NAME_SOURCES[from](projectId)} value={value ?? ''} emptyLabel={emptyLabel} allowNew />;
}

/** いくつも選ぶ欄。「、」で並べた1つの文字で持つ。 */
export function NamesField({ projectId, from, value, onChange, dense, ...rest }: Props & { dense?: boolean }) {
  return (
    <PickManyField
      {...rest}
      options={() => NAME_SOURCES[from](projectId)}
      values={splitNames(value)}
      onChange={(names) => onChange(names.join('、'))}
      allowNew
      spaced
      dense={dense}
    />
  );
}
