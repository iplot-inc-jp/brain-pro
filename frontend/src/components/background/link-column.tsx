'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePageHistory } from '@/components/history/page-history';
import { PickManyDialog } from '@/components/ui/pick-field';
import type { SheetColumn, SheetRow } from '@/components/ui/sheet-table';
import { api } from '@/lib/api';
import type { GapItemLite } from '@/lib/gap-items';

/** 表の行につなげる、ほかの一覧の項目。name は1行の文字（コピーと貼り付けの突き合わせに使う） */
export interface LinkItem {
  id: string;
  name: string;
  label: string;
  sub?: string;
}

const oneLine = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const idsIn = (row: SheetRow, key: string): string[] => (row[key] as string[] | undefined) ?? [];

export type GapLink = Pick<GapItemLite, 'id' | 'businessArea' | 'gapDescription'>;
export const gapItem = (gap: GapLink): LinkItem => ({
  id: gap.id,
  name: [oneLine(gap.businessArea), oneLine(gap.gapDescription)].filter(Boolean).join('：'),
  label: oneLine(gap.businessArea),
  sub: oneLine(gap.gapDescription),
});
type RequirementLink = { id: string; code: string | null; title: string; children?: RequirementLink[] };
/** 親子になっている要求も、1列に並べる */
const flat = (list: RequirementLink[]): RequirementLink[] => list.flatMap((item) => [item, ...flat(item.children ?? [])]);
const requirementItem = ({ id, code, title }: RequirementLink): LinkItem => {
  const name = [oneLine(code), oneLine(title)].filter(Boolean).join('　');
  return { id, name, label: name };
};

export interface LinkItems {
  /** null = 読み込み前か、読めなかった。このときに選び直すと、つないであるものを消してしまうので選ばせない */
  gaps: LinkItem[] | null;
  requirements: LinkItem[] | null;
  /** 読み終えた（読めなかったときも） */
  settled: boolean;
  error: string | null;
  addGap: (gap: GapLink) => void;
}

/** GAP一覧と要求を読む。 */
export function useLinkItems(projectId: string): LinkItems {
  const [gaps, setGaps] = useState<LinkItem[] | null>(null);
  const [requirements, setRequirements] = useState<LinkItem[] | null>(null);
  const [failed, setFailed] = useState<string[] | null>(null);
  const load = useCallback(async () => {
    const [gap, requirement] = await Promise.allSettled([
      api<GapLink[]>(`/projects/${projectId}/gap-items`),
      api<RequirementLink[]>(`/requirements/project/${projectId}`),
    ]);
    if (gap.status === 'fulfilled') setGaps(gap.value.map(gapItem));
    if (requirement.status === 'fulfilled') setRequirements(Array.from(new Map(flat(requirement.value).map((item) => [item.id, requirementItem(item)])).values()));
    setFailed([gap.status === 'rejected' && 'GAP一覧', requirement.status === 'rejected' && '要求'].filter((name) => name !== false));
  }, [projectId]);
  useEffect(() => void load(), [load]);
  usePageHistory({ refresh: load });
  return {
    gaps,
    requirements,
    settled: failed !== null,
    error: failed?.length ? `${failed.join('と')}を取得できませんでした。紐付けるには、画面を再読み込みしてください。` : null,
    addGap: (gap) => setGaps((now) => [...(now ?? []), gapItem(gap)]),
  };
}

/** ほかの一覧の項目をいくつでもつなげる列。 */
export function linkColumn({ key, items, color, ...column }: { key: string; items: LinkItem[] | null; color: string } & Pick<SheetColumn, 'label' | 'width'>): SheetColumn {
  const linked = (row: SheetRow) => idsIn(row, key).flatMap((id) => items?.find((item) => item.id === id) ?? []);
  const count = (row: SheetRow) => (idsIn(row, key).length ? `${idsIn(row, key).length}件` : '');
  return {
    ...column,
    key,
    readOnly: !items,
    custom: {
      text: (row) => (items ? linked(row).map(({ name }) => name).join('\n') : count(row)),
      fromText: (text) => {
        const names = text.split('\n').map(oneLine).filter(Boolean);
        const ids = names.flatMap((name) => items?.find((item) => oneLine(item.name) === name || item.label === name)?.id ?? []);
        // 1つも見つからない文字を貼っても、つないであるものは外さない
        return names.length > 0 && ids.length === 0 ? {} : { [key]: Array.from(new Set(ids)) };
      },
      render: (row) => (
        <span className="flex flex-wrap gap-1">
          {items
            ? linked(row).map(({ id, name }) => (
                <span key={id} title={name} className={`max-w-full truncate rounded px-1.5 ${color}`}>
                  {name}
                </span>
              ))
            : count(row)}
        </span>
      ),
      editor: ({ row, label, onSave, onClose }) => (
        <PickManyDialog
          label={label}
          options={(items ?? []).map((item) => ({ value: item.id, label: item.label, sub: item.sub }))}
          values={linked(row).map(({ id }) => id)}
          onChange={(ids) => onSave({ [key]: ids })}
          onClose={onClose}
        />
      ),
    },
  };
}
export const linkedIds = (row: SheetRow, key: string, items: LinkItem[] | null) => idsIn(row, key).filter((id) => items?.some((item) => item.id === id));
