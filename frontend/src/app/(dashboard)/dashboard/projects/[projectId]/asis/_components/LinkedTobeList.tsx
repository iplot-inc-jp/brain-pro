'use client';

import Link from 'next/link';
import { Columns2, X } from 'lucide-react';
import { PickField } from '@/components/ui/pick-field';
import { namedOptions } from '@/lib/pick-options';

type LinkableFlow = {
  id: string;
  name: string;
  kind: 'ASIS' | 'TOBE';
  /** TOBE が対応する ASIS（TOBE のみ）。 */
  asisFlowId?: string | null;
};

/**
 * ASIS カードの「対応TOBE」。1 つの ASIS に複数の TOBE（案）が対応しうるので、すべて並べて
 * 1 件ずつ足し引きする。紐づけは TOBE 側の asisFlowId なので、ほかの ASIS に対応している
 * TOBE を選ぶとそちらから外れる。黙って外さず、確かめてから付け替える。
 */
export function LinkedTobeList({
  projectId,
  asisFlowId,
  flows,
  onLink,
}: {
  projectId: string;
  asisFlowId: string;
  flows: LinkableFlow[];
  /** TOBE の対応ASISを変える（null で外す）。 */
  onLink: (tobeFlowId: string, asisFlowId: string | null) => void;
}) {
  const tobeFlows = flows.filter((f) => f.kind === 'TOBE');
  const linked = tobeFlows.filter((t) => t.asisFlowId === asisFlowId);
  const others = tobeFlows.filter((t) => t.asisFlowId !== asisFlowId);
  const linkedAsisName = (tobe: LinkableFlow) =>
    tobe.asisFlowId ? flows.find((f) => f.id === tobe.asisFlowId)?.name ?? '別のASIS' : null;

  const add = (tobeFlowId: string) => {
    const tobe = others.find((t) => t.id === tobeFlowId);
    if (!tobe) return;
    const current = linkedAsisName(tobe);
    if (
      current &&
      !window.confirm(
        `「${tobe.name}」は現在「${current}」に対応しています。\nこのASISに変更しますか？（「${current}」との対応は解除されます）`,
      )
    ) {
      return;
    }
    onLink(tobeFlowId, asisFlowId);
  };

  return (
    // クリックがカード遷移へ波及しないよう stopPropagation。
    <div
      className="flex flex-col gap-1.5 text-xs text-muted-foreground"
      onClick={(e) => e.stopPropagation()}
    >
      <span>対応TOBE</span>
      {linked.map((t) => (
        <div key={t.id} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-gray-900" title={t.name}>
            {t.name}
          </span>
          <Link
            href={`/dashboard/projects/${projectId}/flows/compare?asis=${asisFlowId}&tobe=${t.id}`}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-indigo-600 hover:underline"
          >
            <Columns2 className="h-3.5 w-3.5" />
            比較
          </Link>
          <button
            type="button"
            onClick={() => onLink(t.id, null)}
            title="この対応を解除"
            aria-label={`「${t.name}」との対応を解除`}
            className="shrink-0 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      {others.length > 0 && (
        <PickField
          label="対応するTOBE"
          options={namedOptions(others, (t) => {
            const current = linkedAsisName(t);
            return current && `「${current}」に対応中`;
          })}
          value=""
          onChange={add}
          placeholder={linked.length > 0 ? 'TOBEを追加…' : 'TOBEを選択…'}
          className="px-2 py-1 text-xs"
        />
      )}
    </div>
  );
}
