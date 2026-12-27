'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_DEFINITION,
  flowDefinitionApi,
  type FlowContent,
  type FlowDefinition,
} from '@/lib/flow-definition';
import { onBeforeRestore } from '@/lib/operation-history';

/** 入力が止まってから自動保存するまでの時間。 */
const AUTOSAVE_MS = 800;

function toPatch(def: FlowDefinition): Partial<FlowDefinition> {
  const keys = Object.keys(EMPTY_DEFINITION) as Array<keyof typeof EMPTY_DEFINITION>;
  return {
    ...Object.fromEntries(keys.map((k) => [k, def[k]])),
    doSteps: def.doSteps.map((s) => s.trim()).filter((s) => s.length > 0),
  };
}

/**
 * 個別定義のうち、手で書く分の編集と自動保存。フロー図から分かる分（content）は読むだけ。
 *
 * - 保存の応答で画面を書き戻さない（応答待ちの間の入力や、空の手順の行が消えるため）。
 * - 編集の世代（rev）で「どこまで保存できたか」を数え、応答待ちの間の編集は続けて保存する。
 * - 離れるとき、まだ届いていない編集を保存する。
 */
export function useDefinitionDraft({
  flowId,
  version,
  canEdit,
  onLeaveError,
}: {
  flowId: string;
  /** 操作を戻すたびに変わる値。変わったら読み直す */
  version: number;
  canEdit: boolean;
  /** 画面を離れたあとの保存に失敗したとき（画面内のエラー表示は使えない）。 */
  onLeaveError?: () => void;
}) {
  const [def, setDef] = useState<FlowDefinition | null>(null);
  const [content, setContent] = useState<FlowContent | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const latestRef = useRef({ def, canEdit, onLeaveError });
  latestRef.current = { def, canEdit, onLeaveError };
  // 編集の世代。savedRev まではサーバへ届いている。failedRev は保存に失敗した世代。
  const revRef = useRef(0);
  const savedRevRef = useRef(0);
  const failedRevRef = useRef(-1);
  const inFlightRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    flowDefinitionApi.get(flowId).then(
      ({ fromFlow, ...saved }) => {
        if (cancelled) return;
        setDef({ ...saved, doSteps: saved.doSteps ?? [] });
        setContent(fromFlow);
      },
      (err) => !cancelled && setLoadError(err instanceof Error ? err.message : '業務定義を読み込めませんでした'),
    );
    return () => {
      cancelled = true;
    };
  }, [flowId, version]);

  /** 工程を直したあとに、フロー図から分かる分だけを読み直す */
  const reloadContent = useCallback(async () => setContent((await flowDefinitionApi.get(flowId)).fromFlow), [flowId]);

  const touch = useCallback(() => {
    revRef.current += 1;
    setSavedAt(null);
  }, []);

  const edit = useCallback(
    (patch: Partial<FlowDefinition>) => {
      setDef((prev) => (prev ? { ...prev, ...patch } : prev));
      touch();
    },
    [touch],
  );
  const setField = useCallback((key: Exclude<keyof FlowDefinition, 'flowId' | 'doSteps'>, value: string | null) => edit({ [key]: value }), [edit]);
  const setSteps = useCallback((doSteps: string[]) => edit({ doSteps }), [edit]);

  const save = useCallback(async () => {
    const { def: current, canEdit: allowed } = latestRef.current;
    if (!allowed || !current) return;
    const rev = revRef.current;
    setSaving(true);
    setSaveError(null);
    const run = flowDefinitionApi.upsert(flowId, toPatch(current)).then(
      () => {
        savedRevRef.current = rev;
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
  }, [canEdit, def, savedAt, saving, save]);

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
      const { def: last, canEdit: allowed } = latestRef.current;
      if (!allowed || !last) return;
      // 送信中の保存と順番が入れ替わらないよう、終わるのを待ってから送る。
      void inFlightRef.current.then(() => {
        if (revRef.current === savedRevRef.current) return;
        flowDefinitionApi
          .upsert(flowId, toPatch(last))
          .catch(() => latestRef.current.onLeaveError?.());
      });
    },
    [flowId],
  );

  return { def, content, loadError, saving, saveError, savedAt, setField, setSteps, reloadContent, save };
}
