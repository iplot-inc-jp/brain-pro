'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ChevronDown, Loader2, Plus } from 'lucide-react';
import { deletedItemsApi } from '@/lib/known-items';
import { createRisk, listRiskSigns, type Risk, type RiskSign } from '@/lib/risks';
import { signToInput } from '@/lib/risk-view';

/** 自動の点検。開くたびに記録を見直し、気になる所と最初の一歩を並べる（AI は使わない）。 */
export function RiskSignsPanel({
  projectId,
  risks,
  canEdit,
  onRegistered,
  onOpen,
}: {
  projectId: string;
  /** 変わるたびに点検し直す */
  risks: readonly Risk[];
  canEdit: boolean;
  onRegistered: () => Promise<void>;
  onOpen: (riskId: string) => void;
}) {
  const [signs, setSigns] = useState<RiskSign[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** 一覧がすぐ見えるよう、ふだんは1行にたたむ。リスクがまだ無いときは、ここから始められるよう開いておく。 */
  const [startOpen] = useState(risks.length === 0);

  useEffect(() => {
    let cancelled = false;
    listRiskSigns(projectId)
      .then((next) => {
        if (cancelled) return;
        setSigns(next);
        setError(null);
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : '自動点検に失敗しました。');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, risks]);

  const register = async (sign: RiskSign, restoreId?: string) => {
    setBusy(sign.key);
    setError(null);
    try {
      if (restoreId) await deletedItemsApi.restore(projectId, { model: 'risk', id: restoreId });
      else await createRisk(projectId, signToInput(sign, risks.length));
      await onRegistered();
    } catch (e) {
      setError(e instanceof Error ? e.message : '登録に失敗しました。');
    }
    setBusy(null);
  };

  return (
    <section aria-label="自動点検" className="rounded-lg border border-gray-200 bg-white">
      <details className="group/panel" open={startOpen}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2 text-sm hover:bg-gray-50 [&::-webkit-details-marker]:hidden">
          <ChevronDown className="h-4 w-4 shrink-0 -rotate-90 text-gray-400 transition-transform group-open/panel:rotate-0" />
          <h2 className="font-semibold text-[#050f3e]">自動点検</h2>
          {!signs && !error && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" aria-label="点検中" />}
          {!!signs?.length && <span className="text-xs font-medium text-amber-700">{signs.length}件見つかりました</span>}
          {signs?.length === 0 && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" />
              現在の記録に、確認が必要な点はありません。
            </span>
          )}
          <span className="hidden min-w-0 truncate text-xs text-gray-500 md:inline">
            確認事項・タスク・決定・画面などの記録を自動で点検し、確認が必要な点を表示します。解消すると消えます。
          </span>
        </summary>
        <div className="border-t border-gray-100 p-3">
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <ul className="space-y-1.5">
            {signs?.map((sign) => (
              <li key={sign.key}>
                <details className="group rounded-md border border-gray-200">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm hover:bg-gray-50 [&::-webkit-details-marker]:hidden">
                    <ChevronDown className="h-4 w-4 shrink-0 -rotate-90 text-gray-400 transition-transform group-open:rotate-0" />
                    <span className="flex-1 text-gray-800">{sign.title}</span>
                    {sign.registeredRiskId && (
                      <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-800">登録済み</span>
                    )}
                    {sign.deletedRisk && (
                      <span className="whitespace-nowrap rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">{sign.deletedRisk.status}</span>
                    )}
                    {sign.count > 0 && <span className="font-bold tabular-nums text-gray-900">{sign.count}件</span>}
                  </summary>
                  <div className="space-y-3 border-t border-gray-100 px-4 py-3 text-sm">
                    {sign.items.length > 0 && (
                      <ul className="list-disc space-y-1 pl-5 text-gray-700 marker:text-gray-300">
                        {sign.items.map((item, i) => (
                          <li key={i}>
                            <Link href={`/dashboard/projects/${projectId}/${item.path}`} className="text-blue-700 hover:underline">
                              {item.text}
                            </Link>
                          </li>
                        ))}
                        {sign.count > sign.items.length && (
                          <li className="list-none text-xs text-gray-500">ほか{sign.count - sign.items.length}件</li>
                        )}
                      </ul>
                    )}
                    <p className="rounded-md bg-blue-50 px-3 py-2 leading-6 text-gray-800">
                      <span className="mr-2 text-xs font-semibold text-blue-800">最初の一歩</span>
                      {sign.firstStep}
                    </p>
                    {sign.registeredRiskId ? (
                      <button
                        type="button"
                        onClick={() => onOpen(sign.registeredRiskId!)}
                        className="text-sm font-medium text-blue-700 hover:underline"
                      >
                        登録したリスクを開く
                      </button>
                    ) : (
                      canEdit && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void register(sign)}
                          title={sign.risk.event ?? undefined}
                          className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                          {busy === sign.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                          リスクに登録
                        </button>
                      )
                    )}
                    {canEdit && sign.deletedRisk && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void register(sign, sign.deletedRisk!.id)}
                        className="ml-2 text-sm font-medium text-blue-700 hover:underline disabled:opacity-50"
                      >
                        削除したリスクを復元
                      </button>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </div>
      </details>
    </section>
  );
}
