'use client';

/**
 * ASIS⇔TOBE 比較ビュー。
 *
 * ASIS フローと、それに対応する TOBE フローを、画面いっぱいの上下50/50に並べて見比べる。
 * 対応付けは BusinessFlow.asisFlowId（TOBEフロー → 対応ASISフロー）で解決する。
 *
 *  - useSearchParams で asis(=ASISフローID) / tobe(=TOBEフローID) を受ける。
 *    比べるフローは上の帯でいつでも替えられ、ASIS を選ぶと対応 TOBE
 *    （tobeFlows.find(t => t.asisFlowId === asisId)）を自動選択する。
 *  - 各ペインは既存 SwimlaneCanvas を embedded（閲覧用埋め込み）で流用する。
 *    embedded のとき SwimlaneCanvas 自前のツールバー/全画面/IO候補パネル/パンくず
 *    バッジは描画されない。編集系コールバック（onXxx）も一切渡さない。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useParams, useRouter, useSearchParams } from 'next/navigation';
import { Loader2, Maximize2, Minimize2 } from 'lucide-react';
import { CanvasPage, CanvasToolbar, ToolButton } from '@/components/ui/canvas-page';
import { FULL_SCREEN_CLASS, useFullScreen } from '@/components/ui/full-screen';
import { PickField } from '@/components/ui/pick-field';
import { treeOptions } from '@/lib/pick-options';
import { SwimlaneCanvas } from '@/components/flow-editor/SwimlaneCanvas';
import { unusedRoleIds } from '@/components/flow-editor/flow-lane-visibility';
import type { FlowData, FlowSummary, Role } from '@/components/flow-editor/flow-types';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

function getHeaders(): Record<string, string> {
  const token =
    typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

const BADGE = { ASIS: 'bg-blue-100 text-blue-700', TOBE: 'bg-emerald-100 text-emerald-700' };

/** 比べる業務フローを選ぶ欄。 */
function FlowSelect({
  kind,
  value,
  flows,
  onChange,
}: {
  kind: 'ASIS' | 'TOBE';
  value: string | null;
  flows: FlowSummary[];
  onChange: (id: string | null) => void;
}) {
  return (
    <div className="flex w-[calc(100%-2.5rem)] min-w-0 items-center gap-1.5 sm:mr-2 sm:w-auto">
      <span className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold ${BADGE[kind]}`}>{kind}</span>
      <PickField
        label={`${kind}フロー`}
        options={treeOptions(flows)}
        value={value ?? ''}
        onChange={(id) => onChange(id || null)}
        emptyLabel="選択してください"
        className="min-h-8 flex-1 py-1 text-xs sm:w-72 sm:flex-none"
      />
    </div>
  );
}

/**
 * 図の1面（上=ASIS / 下=TOBE）。relative で SwimlaneCanvas を満たし、
 * 左上に ASIS / TOBE の印だけを重ねる（フロー名は上の帯にある）。
 * 未選択/未取得ならプレースホルダを表示する。
 */
function ComparePane({
  kind,
  flowData,
  roles,
  projectId,
  loading,
}: {
  kind: 'ASIS' | 'TOBE';
  flowData: FlowData | null;
  roles: Role[];
  projectId: string;
  loading: boolean;
}) {
  return (
    // 高さが半分なので、ミニマップも半分にして図の端を隠さない
    <div className="relative h-full w-full overflow-hidden bg-white [&_.react-flow\_\_minimap]:origin-bottom-right [&_.react-flow\_\_minimap]:scale-50">
      <span className={`pointer-events-none absolute left-2 top-2 z-10 rounded px-1.5 py-0.5 text-[11px] font-bold ${BADGE[kind]}`}>
        {kind}
      </span>
      {loading && !flowData ? (
        // 初回ロードのみスピナー。再取得中（flowData あり）はキャンバスを差し替えない。
        <div className="flex h-full items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
        </div>
      ) : flowData ? (
        // 編集系コールバックは渡さない＝閲覧用途。embedded で自前ツールバー等を隠す。
        <SwimlaneCanvas
          flowData={flowData}
          roles={roles}
          hiddenRoleIds={unusedRoleIds({ nodes: flowData.nodes, roles, laneHeights: flowData.laneHeights })}
          projectId={projectId}
          embedded
        />
      ) : (
        <div className="flex h-full items-center justify-center px-6 text-center text-sm text-gray-600">
          上の「{kind}」から業務フローを選択してください
        </div>
      )}
    </div>
  );
}

export default function FlowComparePage() {
  const params = useParams();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const projectId = params.projectId as string;

  // URL クエリの asis / tobe（選択の単一ソース）。
  const asisParam = searchParams.get('asis');
  const tobeParam = searchParams.get('tobe');

  const [flowSummaries, setFlowSummaries] = useState<FlowSummary[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);

  // 選択中の ASIS / TOBE フローID（null=未選択）。
  const [asisId, setAsisId] = useState<string | null>(asisParam);
  const [tobeId, setTobeId] = useState<string | null>(tobeParam);

  // 2つの図をまとめて全画面にする（SwimlaneCanvas 自前の全画面は embedded で消えている）。
  const fullScreen = useFullScreen();

  // URL → state 同期。同一ルートのままクエリだけ変わる遷移（クライアントナビ・
  // ブラウザ戻る/進む・URL手編集）でも表示中フローを追従させる。
  // セレクタ操作は handleSelectAsis/handleSelectTobe で先に URL を更新するため、
  // この effect はそれを state に反映するだけで巻き戻しは起きない（URL が単一ソース）。
  useEffect(() => {
    setAsisId(asisParam);
    setTobeId(tobeParam);
  }, [asisParam, tobeParam]);

  const [asisFlow, setAsisFlow] = useState<FlowData | null>(null);
  const [tobeFlow, setTobeFlow] = useState<FlowData | null>(null);

  const [listLoading, setListLoading] = useState(true);
  const [asisLoading, setAsisLoading] = useState(false);
  const [tobeLoading, setTobeLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // フロー一覧（セレクタ＋対応解決用）とロール一覧を取得。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setListLoading(true);
      setError(null);
      try {
        const headers = getHeaders();
        const [flowRes, rolesRes] = await Promise.all([
          fetch(`${API_URL}/api/business-flows/project/${projectId}/all`, { headers }),
          fetch(`${API_URL}/api/roles/project/${projectId}`, { headers }),
        ]);
        if (!cancelled && flowRes.ok) {
          const data = await flowRes.json();
          setFlowSummaries(Array.isArray(data) ? data : []);
        } else if (!cancelled) {
          setError('業務フローの読込に失敗しました');
        }
        if (!cancelled && rolesRes.ok) {
          const data = await rolesRes.json();
          setRoles(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.error('Failed to fetch compare data:', err);
        if (!cancelled) setError('読込中にエラーが発生しました');
      } finally {
        if (!cancelled) setListLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const asisFlows = useMemo(
    () => flowSummaries.filter((f) => f.kind === 'ASIS'),
    [flowSummaries]
  );
  const tobeFlows = useMemo(
    () => flowSummaries.filter((f) => f.kind === 'TOBE'),
    [flowSummaries]
  );

  // ASIS を選んだとき、対応する TOBE（asisFlowId 一致）を自動選択する。
  // FlowSummary.asisFlowId は project/:id/all（toResponse）が返す正式フィールド。
  const tobeForAsis = useCallback(
    (id: string): string | null => {
      const matched = tobeFlows.find((t) => t.asisFlowId === id);
      return matched?.id ?? null;
    },
    [tobeFlows]
  );

  // 選択を URL クエリへ反映（単一ソース化）。state は上の URL→state effect で追従する。
  const pushSelection = useCallback(
    (nextAsis: string | null, nextTobe: string | null) => {
      const sp = new URLSearchParams();
      if (nextAsis) sp.set('asis', nextAsis);
      if (nextTobe) sp.set('tobe', nextTobe);
      const qs = sp.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname);
    },
    [router, pathname]
  );

  // ASIS セレクタ変更: 対応 TOBE を自動選択（無ければ現状維持）。
  const handleSelectAsis = useCallback(
    (id: string | null) => {
      const auto = id ? tobeForAsis(id) : null;
      pushSelection(id, auto ?? tobeId);
    },
    [tobeForAsis, pushSelection, tobeId]
  );

  // ASIS だけを指定した URL で開いたときも、対応する TOBE を選んでおく。
  useEffect(() => {
    if (!asisId || tobeId) return;
    const auto = tobeForAsis(asisId);
    if (auto) pushSelection(asisId, auto);
  }, [asisId, tobeId, tobeForAsis, pushSelection]);

  // TOBE セレクタ変更。
  const handleSelectTobe = useCallback(
    (id: string | null) => {
      pushSelection(asisId, id);
    },
    [pushSelection, asisId]
  );

  // ASIS フロー詳細を取得。
  useEffect(() => {
    if (!asisId) {
      setAsisFlow(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setAsisLoading(true);
      try {
        const res = await fetch(`${API_URL}/api/business-flows/${asisId}`, {
          headers: getHeaders(),
        });
        if (!cancelled && res.ok) setAsisFlow(await res.json());
        else if (!cancelled) setAsisFlow(null);
      } catch (err) {
        console.error('Failed to fetch ASIS flow:', err);
        if (!cancelled) setAsisFlow(null);
      } finally {
        if (!cancelled) setAsisLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [asisId]);

  // TOBE フロー詳細を取得。
  useEffect(() => {
    if (!tobeId) {
      setTobeFlow(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setTobeLoading(true);
      try {
        const res = await fetch(`${API_URL}/api/business-flows/${tobeId}`, {
          headers: getHeaders(),
        });
        if (!cancelled && res.ok) setTobeFlow(await res.json());
        else if (!cancelled) setTobeFlow(null);
      } catch (err) {
        console.error('Failed to fetch TOBE flow:', err);
        if (!cancelled) setTobeFlow(null);
      } finally {
        if (!cancelled) setTobeLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tobeId]);

  return (
    <CanvasPage
      title="ASIS⇔TOBE 比較"
      help="現状（ASIS）とあるべき姿（TOBE）の業務フローを、上下に並べて比較します。ASIS を選択すると、対応する TOBE が自動で選択されます。対応は、TOBE の業務フローの「対応ASIS」で設定します。"
      backHref={`/dashboard/projects/${projectId}/asis`}
      backLabel="ASIS 管理へ戻る"
      notice={
        error ? (
          <p role="alert" className="shrink-0 border-b border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">
            {error}
          </p>
        ) : null
      }
    >
      {/* 上半分 = ASIS / 下半分 = TOBE */}
      <div className={`flex flex-col ${fullScreen.on ? FULL_SCREEN_CLASS : 'h-full'}`}>
        <CanvasToolbar inline={fullScreen.on}>
          <FlowSelect kind="ASIS" value={asisId} flows={asisFlows} onChange={handleSelectAsis} />
          <FlowSelect kind="TOBE" value={tobeId} flows={tobeFlows} onChange={handleSelectTobe} />
          <ToolButton
            icon={fullScreen.on ? Minimize2 : Maximize2}
            label={fullScreen.on ? '縮小' : '全画面'}
            showLabel={fullScreen.on ? 'always' : 'never'}
            onClick={fullScreen.toggle}
            title={fullScreen.on ? '全画面を解除（Esc）' : '全画面表示'}
          />
        </CanvasToolbar>
        <div className="min-h-0 flex-1">
          <ComparePane kind="ASIS" flowData={asisFlow} roles={roles} projectId={projectId} loading={listLoading || asisLoading} />
        </div>
        <div className="min-h-0 flex-1 border-t border-gray-300">
          <ComparePane kind="TOBE" flowData={tobeFlow} roles={roles} projectId={projectId} loading={listLoading || tobeLoading} />
        </div>
      </div>
    </CanvasPage>
  );
}
