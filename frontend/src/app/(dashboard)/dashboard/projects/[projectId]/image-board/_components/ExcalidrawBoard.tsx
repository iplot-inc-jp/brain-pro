'use client';

// Excalidraw 埋め込みキャンバス本体。
// このファイルは window 依存の Excalidraw を静的 import するため、
// 親ページから next/dynamic(ssr:false) 経由でのみ読み込むこと。
import { useCallback, useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import { Excalidraw, getSceneVersion } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import type {
  ExcalidrawInitialDataState,
  BinaryFiles,
} from '@excalidraw/excalidraw/types';
import { imageBoardApi, type ImageBoardScene } from '@/lib/image-board';
import { onBeforeRestore } from '@/lib/operation-history';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** 見ている場所と拡大率 */
export interface BoardView {
  boardId: string;
  appState: ExcalidrawInitialDataState['appState'];
}

interface Props {
  boardId: string;
  /** サーバから読み込んだ保存済みシーン（新規は null）。 */
  initialScene: ImageBoardScene;
  readOnly: boolean;
  /** 同じボードを読み直したときに、同じ所を見せるための控え */
  view?: MutableRefObject<BoardView | null>;
  onSaveStateChange?: (state: SaveState) => void;
}

const SAVE_DEBOUNCE_MS = 900;

export default function ExcalidrawBoard({
  boardId,
  initialScene,
  readOnly,
  view,
  onSaveStateChange,
}: Props) {
  // 直近に保存（or 読込）した要素バージョン。変化が無い onChange（純粋なビュー操作）は無視する。
  const lastVersionRef = useRef<number>(
    getSceneVersion(
      (initialScene?.elements ?? []) as Parameters<typeof getSceneVersion>[0],
    ),
  );
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveStateChangeRef = useRef(onSaveStateChange);
  onSaveStateChangeRef.current = onSaveStateChange;

  // 初期データ（マウント時のみ Excalidraw に渡る）。null=白紙。
  const initialData: ExcalidrawInitialDataState | null = useMemo(() => {
    if (!initialScene) return null;
    return {
      elements: (initialScene.elements ??
        []) as ExcalidrawInitialDataState['elements'],
      appState: {
        ...initialScene.appState,
        ...(view?.current?.boardId === boardId ? view.current.appState : {}),
      } as ExcalidrawInitialDataState['appState'],
      files: (initialScene.files ?? {}) as BinaryFiles,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときの場所だけを使う
  }, [initialScene]);

  // 最後に onChange で受け取ったシーン。保存は必ずここから行う。
  // アンマウント時の後始末（useEffect の cleanup）が走る頃には Excalidraw は自分の scene / files を
  // 空へ差し替え済みで、api から読むと「空のシーン」を保存してボードを消してしまう。
  const latestSceneRef = useRef<{
    elements: Parameters<typeof getSceneVersion>[0];
    files: BinaryFiles;
    viewBackgroundColor: string;
  } | null>(null);
  // サーバへ届いていない変更があるか（保存の失敗も含む）。
  const unsavedRef = useRef(false);

  const flushSave = useCallback(() => {
    saveTimer.current = null;
    const latest = latestSceneRef.current;
    if (!latest || !unsavedRef.current) return;
    unsavedRef.current = false;
    // appState は背景色のみ保存（選択ツール/スクロール/ズーム等の揮発値は保存しない）。
    const scene = {
      elements: latest.elements.filter((e) => !e.isDeleted),
      files: latest.files,
      appState: { viewBackgroundColor: latest.viewBackgroundColor },
    };
    onSaveStateChangeRef.current?.('saving');
    imageBoardApi
      .update(boardId, { scene })
      .then(() => onSaveStateChangeRef.current?.('saved'))
      .catch(() => {
        unsavedRef.current = true;
        onSaveStateChangeRef.current?.('error');
      });
  }, [boardId]);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
  }, [flushSave]);

  const handleChange = useCallback(
    (
      elements: Parameters<typeof getSceneVersion>[0],
      appState: { viewBackgroundColor: string; scrollX: number; scrollY: number; zoom: { value: number } },
      files: BinaryFiles,
    ) => {
      if (view) {
        const { scrollX, scrollY, zoom } = appState;
        view.current = { boardId, appState: { scrollX, scrollY, zoom } as BoardView['appState'] };
      }
      if (readOnly) return;
      // 画像の実体（files）は要素より遅れて届くことがあるため、毎回控える。
      latestSceneRef.current = {
        elements,
        files,
        viewBackgroundColor: appState.viewBackgroundColor,
      };
      const v = getSceneVersion(elements);
      if (v === lastVersionRef.current) return; // 要素変化なし＝保存不要
      lastVersionRef.current = v;
      unsavedRef.current = true;
      scheduleSave();
    },
    [readOnly, scheduleSave, view, boardId],
  );

  // アンマウント時（ボード切替/離脱）と操作を戻す前に、まだ届いていない変更だけを保存する。
  useEffect(() => {
    const flush = () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (!readOnly) flushSave();
    };
    const off = onBeforeRestore(flush);
    return () => {
      off();
      flush();
    };
  }, [flushSave, readOnly]);

  return (
    <div className="h-full w-full">
      <Excalidraw
        initialData={initialData}
        onChange={handleChange}
        viewModeEnabled={readOnly}
        theme="light"
        langCode="ja-JP"
      />
    </div>
  );
}
