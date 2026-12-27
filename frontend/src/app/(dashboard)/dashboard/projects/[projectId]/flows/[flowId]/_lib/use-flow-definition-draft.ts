'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_DEFINITION,
  flowDefinitionApi,
  type FlowDefinition,
} from '@/lib/flow-definition';
import { onBeforeRestore } from '@/lib/operation-history';
import type { DerivedDefinition } from '@/lib/derive-flow-definition';

/** 入力が止まってから自動保存するまでの時間。 */
const AUTOSAVE_MS = 800;

/** フロー図から提案できる単一行の項目（空欄のときだけ提案する）。 */
const PROPOSABLE = [
  { key: 'trigger', label: 'トリガー' },
  { key: 'owner', label: '担当' },
  { key: 'system', label: '使用システム' },
] as const;

const isBlank = (v: string | null | undefined) => !(v ?? '').trim();

function toPatch(def: FlowDefinition, steps: string[]): Partial<FlowDefinition> {
  const keys = Object.keys(EMPTY_DEFINITION) as Array<keyof typeof EMPTY_DEFINITION>;
  return {
    ...Object.fromEntries(keys.map((k) => [k, def[k]])),
    doSteps: steps.map((s) => s.trim()).filter((s) => s.length > 0),
  };
}

/**
 * 個別定義（フロー 1 本分の業務定義）の編集中の内容と自動保存。
 *
 * - 保存の応答で画面を書き戻さない（応答待ちの間の入力や、空の手順の行が消えるため）。
 * - 編集の世代（rev）で「どこまで保存できたか」を数え、応答待ちの間の編集は続けて保存する。
 * - 離れるとき、まだ届いていない編集を保存する。
 * - フロー図から導いた値は空欄への提案として見せるだけで、編集か保存をするまで送らない。
 */
export function useFlowDefinitionDraft({
  flowId,
  canEdit,
  derived,
  onLeaveError,
}: {
  flowId: string;
  canEdit: boolean;
  /** フロー図から導いた値。フロー図がまだ読めていない・空のときは null。 */
  derived: DerivedDefinition | null;
  /** 画面を離れたあとの保存に失敗したとき（画面内のエラー表示は使えない）。 */
  onLeaveError?: () => void;
}) {
  const [def, setDef] = useState<FlowDefinition | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [proposed, setProposed] = useState<string[]>([]);

  const latestRef = useRef({ def, steps, canEdit, onLeaveError });
  latestRef.current = { def, steps, canEdit, onLeaveError };
  // 編集の世代。savedRev まではサーバへ届いている。failedRev は保存に失敗した世代。
  const revRef = useRef(0);
  const savedRevRef = useRef(0);
  const failedRevRef = useRef(-1);
  const inFlightRef = useRef<Promise<void>>(Promise.resolve());
  const proposedForRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    flowDefinitionApi
      .get(flowId)
      .then((d) => {
        if (cancelled) return;
        setDef(d);
        setSteps(Array.isArray(d.doSteps) ? d.doSteps : []);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Unknown error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [flowId]);

  // 空欄への提案（フローごとに 1 回）。rev を進めないので、開いただけでは保存されない。
  useEffect(() => {
    if (loading || !def || !derived || !canEdit) return;
    if (proposedForRef.current === flowId) return;
    proposedForRef.current = flowId;

    const labels: string[] = [];
    if (steps.length === 0 && derived.doSteps.length > 0) {
      setSteps(derived.doSteps);
      labels.push('手順');
    }
    const fills: Partial<FlowDefinition> = {};
    for (const { key, label } of PROPOSABLE) {
      if (isBlank(def[key]) && derived[key]) {
        fills[key] = derived[key];
        labels.push(label);
      }
    }
    if (Object.keys(fills).length > 0) setDef((prev) => (prev ? { ...prev, ...fills } : prev));
    setProposed(labels);
  }, [loading, def, steps, derived, canEdit, flowId]);

  const touch = useCallback(() => {
    revRef.current += 1;
    setSavedAt(null);
  }, []);

  const setField = useCallback(
    (key: keyof FlowDefinition, value: string | null) => {
      setDef((prev) => (prev ? { ...prev, [key]: value } : prev));
      touch();
    },
    [touch],
  );
  const editSteps = useCallback(
    (edit: (steps: string[]) => string[]) => {
      setSteps(edit);
      touch();
    },
    [touch],
  );
  const addStep = useCallback(() => editSteps((s) => [...s, '']), [editSteps]);
  const updateStep = useCallback(
    (i: number, value: string) => editSteps((s) => s.map((step, k) => (k === i ? value : step))),
    [editSteps],
  );
  const removeStep = useCallback(
    (i: number) => editSteps((s) => s.filter((_, k) => k !== i)),
    [editSteps],
  );
  const moveStep = useCallback(
    (i: number, d: -1 | 1) =>
      editSteps((s) => {
        const j = i + d;
        if (j < 0 || j >= s.length) return s;
        const next = [...s];
        [next[i], next[j]] = [next[j], next[i]];
        return next;
      }),
    [editSteps],
  );

  /** フロー図の内容で上書きする（導けなかった項目は今の値を残す）。 */
  const applyDerived = useCallback(
    (d: DerivedDefinition) => {
      setSteps(d.doSteps);
      setDef((prev) =>
        prev
          ? {
              ...prev,
              trigger: d.trigger ?? prev.trigger,
              owner: d.owner ?? prev.owner,
              system: d.system ?? prev.system,
              input: d.input ?? prev.input,
              output: d.output ?? prev.output,
            }
          : prev,
      );
      touch();
    },
    [touch],
  );

  const save = useCallback(async () => {
    const { def: current, steps: currentSteps, canEdit: allowed } = latestRef.current;
    if (!allowed || !current) return;
    const rev = revRef.current;
    setSaving(true);
    setSaveError(null);
    const run = flowDefinitionApi.upsert(flowId, toPatch(current, currentSteps)).then(
      () => {
        savedRevRef.current = rev;
        setProposed([]);
        // 応答待ちの間に編集されていたら「保存済み」とは出さず、続けて自動保存する。
        if (revRef.current === rev) setSavedAt(Date.now());
      },
      (err) => {
        failedRevRef.current = rev;
        setSaveError(err instanceof Error ? err.message : '保存に失敗しました');
      },
    );
    inFlightRef.current = run;
    await run;
    setSaving(false);
  }, [flowId]);

  // 自動保存。失敗した内容は繰り返し送らず、次の編集か「再保存」を待つ。
  useEffect(() => {
    if (!canEdit || !def || saving) return;
    if (revRef.current === savedRevRef.current || revRef.current === failedRevRef.current) return;
    const t = setTimeout(() => void save(), AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [canEdit, def, steps, savedAt, saving, save]);

  // 操作を戻す前に、まだ届いていない編集を保存する（戻したあとに上書きしないため）。
  useEffect(
    () =>
      onBeforeRestore(() => {
        if (revRef.current !== savedRevRef.current) void save();
      }),
    [save],
  );

  // 離れるとき（タブ切替・画面遷移）に、まだ届いていない編集を保存する。
  useEffect(
    () => () => {
      const { def: last, steps: lastSteps, canEdit: allowed } = latestRef.current;
      if (!allowed || !last) return;
      // 送信中の保存と順番が入れ替わらないよう、終わるのを待ってから送る。
      void inFlightRef.current.then(() => {
        if (revRef.current === savedRevRef.current) return;
        flowDefinitionApi
          .upsert(flowId, toPatch(last, lastSteps))
          .catch(() => latestRef.current.onLeaveError?.());
      });
    },
    [flowId],
  );

  return {
    def,
    steps,
    loading,
    loadError,
    saving,
    saveError,
    savedAt,
    /** 提案として埋めた（まだ保存していない）項目名。 */
    proposed,
    setField,
    addStep,
    updateStep,
    removeStep,
    moveStep,
    applyDerived,
    save,
  };
}
