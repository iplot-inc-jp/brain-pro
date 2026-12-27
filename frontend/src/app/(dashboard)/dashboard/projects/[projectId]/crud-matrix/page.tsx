'use client';

/**
 * CRUD表。上の帯で5つの見方を切り替え、表は画面いっぱいに出す。
 *   機能の洗い出し : テーブル × ロール → CRUD。埋まったマスから機能の一覧を作る。
 *   ロール×CRUD   : ロール × テーブル → CRUD。権限の見直しどころを自動で点検する。
 *   業務×CRUD     : テーブル × 業務フロー → CRUD。どの業務がどのデータを触るかを追う。
 *   API×ロール / ステータス×ロール : 呼び出しの許可、状態ごとに許可する操作。
 *
 * データは既存の Table(columns.crudMappings) / Role / BusinessFlow から集計する。
 */

import { ResizableTable } from '@/components/ui/resizable-table';
import { useState, useEffect, useCallback, useMemo, Fragment, type ReactNode } from 'react';
import { useParams } from 'next/navigation';
import { useKeptState } from '@/components/history/page-history';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { CanvasPage, CanvasToolbar, SEGMENTED, segmentClass } from '@/components/ui/canvas-page';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { useReadOnly } from '@/components/read-only-context';
import { ManualButton } from '@/components/ui/manual-dialog';
import { FeatureSectionIo } from '@/components/io/FeatureSectionIo';
import { useKeyboardShortcuts } from '@/hooks/use-keyboard-shortcuts';
import { useToast } from '@/components/ui/use-toast';
import {
  aggregateCrud,
  planCellChange,
  CRUD_OPS as OPS,
  type CrudAgg as Agg,
  type CrudOp as Op,
  type CrudTable as Table,
} from '@/lib/crud-matrix';
import { responseMessage } from '@/lib/response-message';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { AlertTriangle, Loader2, Plus } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

const OP_LETTER: Record<Op, string> = { CREATE: 'C', READ: 'R', UPDATE: 'U', DELETE: 'D' };
const OP_LABEL: Record<Op, string> = { CREATE: '作成', READ: '参照', UPDATE: '更新', DELETE: '削除' };
const OP_COLOR: Record<Op, string> = {
  CREATE: 'bg-emerald-100 text-emerald-700',
  READ: 'bg-sky-100 text-sky-700',
  UPDATE: 'bg-amber-100 text-amber-700',
  DELETE: 'bg-rose-100 text-rose-700',
};

type Role = { id: string; name: string; type: string; color?: string; order: number };
type Flow = { id: string; name: string; kind?: string };

const MODES = [
  { key: 'features', label: '機能の洗い出し', hint: 'テーブル×ロール。埋めたマスから、機能の一覧を作ります' },
  { key: 'permissions', label: 'ロール×CRUD', hint: 'ロール×テーブル。権限の見直しどころを自動で点検します' },
  { key: 'debug', label: '業務×CRUD', hint: 'テーブル×業務フロー。どの業務がどのデータを触るかを追えます' },
  { key: 'api-roles', label: 'API×ロール', hint: 'どのロールがどの API を呼び出してよいかを決めます' },
  { key: 'status-roles', label: 'ステータス×ロール', hint: '申請中・承認済などの状態ごとに、許可する操作を決めます' },
] as const;
type Mode = (typeof MODES)[number]['key'];

const UNASSIGNED_FLOW = '__none__';

// API×ロール
type ApiRolePermission = { roleId: string; allowed: boolean; note?: string };
type ApiEndpoint = {
  id: string;
  method: string;
  path: string;
  summary?: string | null;
  rolePermissions?: ApiRolePermission[];
};

// ステータス×ロール
type StatusRolePermission = { roleId: string; operations: string[]; note?: string };
type TableStatusItem = {
  id: string;
  value: string;
  label?: string | null;
  order: number;
  rolePermissions?: StatusRolePermission[];
};
type TableWithStatuses = {
  id: string;
  name: string;
  displayName?: string;
  statuses?: TableStatusItem[];
};

// ステータス操作の選択肢（C/R/U/D/承認）
const STATUS_OPS = ['C', 'R', 'U', 'D', '承認'] as const;
const STATUS_OP_LABEL: Record<(typeof STATUS_OPS)[number], string> = {
  C: 'C 作成',
  R: 'R 参照',
  U: 'U 更新',
  D: 'D 削除',
  承認: '承認',
};
const STATUS_OP_COLOR: Record<string, string> = {
  C: 'bg-emerald-100 text-emerald-700',
  R: 'bg-sky-100 text-sky-700',
  U: 'bg-amber-100 text-amber-700',
  D: 'bg-rose-100 text-rose-700',
  承認: 'bg-violet-100 text-violet-700',
};

const METHOD_COLOR: Record<string, string> = {
  GET: 'bg-sky-100 text-sky-700',
  POST: 'bg-emerald-100 text-emerald-700',
  PUT: 'bg-amber-100 text-amber-700',
  PATCH: 'bg-amber-100 text-amber-700',
  DELETE: 'bg-rose-100 text-rose-700',
};

const BADGE = 'inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-[11px] font-bold';
const HEAD = 'border-b border-r border-gray-200 px-2 py-2 text-xs font-semibold text-gray-700';
const CELL = 'h-9 border-b border-r border-gray-200 p-0 text-center';
const FILL = 'flex h-full min-h-9 w-full flex-wrap items-center justify-center gap-0.5 px-1';

interface MatrixColumn {
  id: string;
  label: ReactNode;
  color?: string;
}

/** 見出しの行と左端の列を固定した表。表の中だけがスクロールする。 */
function Matrix({ corner, columns, children }: { corner: string; columns: MatrixColumn[]; children: ReactNode }) {
  return (
    <div className="h-full overflow-auto print:h-auto print:overflow-visible">
      <ResizableTable tableId="crud-matrix" className="w-full border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-20">
          <tr>
            <th className={cn(HEAD, 'sticky left-0 z-10 bg-gray-100 px-3 text-left')}>{corner}</th>
            {columns.map((c) => (
              <th
                key={c.id}
                className={cn(HEAD, 'min-w-28 bg-gray-50 text-center')}
                // ロールの色は、下の行が透けないように白の上へ薄く重ねる
                style={c.color ? { background: `linear-gradient(${c.color}20, ${c.color}20) white` } : undefined}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </ResizableTable>
    </div>
  );
}

function RowHead({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <th
      scope="row"
      className="sticky left-0 z-10 border-b border-r border-gray-200 bg-white px-3 py-1.5 text-left text-xs font-medium text-gray-900 group-hover/row:bg-gray-50"
    >
      <div className={cn('w-28 break-words', wide ? 'sm:w-72' : 'sm:w-48')}>{children}</div>
    </th>
  );
}

/** マス。押せるときだけボタンにする（閲覧だけの人には中身だけを見せる）。 */
function Cell({
  label,
  pressed,
  onClick,
  children,
}: {
  label?: string;
  pressed?: boolean;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <td className={CELL}>
      {onClick ? (
        <button
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={cn(FILL, 'hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400')}
        >
          {children}
        </button>
      ) : (
        <div className={FILL}>{children}</div>
      )}
    </td>
  );
}

const NONE = <span className="text-gray-300">—</span>;

/** 作成・参照・更新・削除の並び。無い操作は薄く出し、文字の位置をそろえる。 */
function CrudBadges({ set }: { set?: Set<Op> }) {
  if (!set?.size) return NONE;
  return (
    <>
      {OPS.map((op) => (
        <span key={op} title={set.has(op) ? OP_LABEL[op] : undefined} className={cn(BADGE, set.has(op) ? OP_COLOR[op] : 'font-normal text-gray-300')}>
          {OP_LETTER[op]}
        </span>
      ))}
    </>
  );
}

function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-gray-600">{text}</p>
      {children}
    </div>
  );
}

const SPINNER = (
  <div className="flex h-full items-center justify-center">
    <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
  </div>
);

export default function CrudMatrixPage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const { canEdit } = useReadOnly();
  const { toast } = useToast();

  // 失敗を画面に出す（握りつぶすと、保存できていないのに保存できたように見える）
  const showError = useCallback(
    (err: unknown, title: string) =>
      toast({ title, description: err instanceof Error ? err.message : undefined, variant: 'destructive' }),
    [toast],
  );

  const [tables, setTables] = useState<Table[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [flows, setFlows] = useState<Flow[]>([]);
  const [aggs, setAggs] = useState<Agg[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useKeptState<Mode>('mode', 'features');
  // 機能の一覧・権限チェックは、表と切り替えて見る
  const [showList, setShowList] = useState(false);
  const [howToOpen, setHowToOpen] = useState(false);
  const changeMode = (next: Mode) => {
    setMode(next);
    setShowList(false);
  };

  // セル編集（table × role の操作トグル）
  const [edit, setEdit] = useState<{
    tableId: string;
    tableName: string;
    roleId: string;
    roleName: string;
    ops: Record<Op, boolean>;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  // API×ロール
  const [apiEndpoints, setApiEndpoints] = useState<ApiEndpoint[]>([]);
  const [apiLoading, setApiLoading] = useState(false);

  // ステータス×ロール
  const [statusTables, setStatusTables] = useState<TableWithStatuses[]>([]);
  const [statusLoading, setStatusLoading] = useState(false);
  // 新規ステータス追加中の入力（tableId → value）
  const [newStatus, setNewStatus] = useState<Record<string, string>>({});

  const getHeaders = useCallback(() => {
    const token = localStorage.getItem('accessToken');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchData = useCallback(async () => {
    try {
      const headers = getHeaders();
      const [tablesRes, rolesRes, flowsRes] = await Promise.all([
        fetch(`${API_URL}/api/tables/project/${projectId}?include=columns`, { headers }),
        fetch(`${API_URL}/api/roles/project/${projectId}`, { headers }),
        fetch(`${API_URL}/api/business-flows/project/${projectId}/all`, { headers }),
      ]);
      for (const res of [tablesRes, rolesRes, flowsRes]) {
        if (!res.ok) throw new Error(await responseMessage(res, '時間をおいて、画面を開き直してください'));
      }
      const tablesData: Table[] = await tablesRes.json();
      const rolesData: Role[] = await rolesRes.json();
      const flowsData: Flow[] = await flowsRes.json();

      setTables(tablesData);
      setRoles([...rolesData].sort((a, b) => a.order - b.order));
      setFlows(flowsData);
      setAggs(aggregateCrud(tablesData));
    } catch (err) {
      showError(err, 'CRUD表を読み込めませんでした');
    } finally {
      setLoading(false);
    }
  }, [projectId, getHeaders, showError]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // API×ロール データ取得
  const fetchApiEndpoints = useCallback(async () => {
    setApiLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/projects/${projectId}/api-endpoints`, {
        headers: getHeaders(),
      });
      if (!res.ok) throw new Error(await responseMessage(res, '時間をおいて、もう一度お試しください'));
      setApiEndpoints(await res.json());
    } catch (err) {
      showError(err, 'API の一覧を読み込めませんでした');
    } finally {
      setApiLoading(false);
    }
  }, [projectId, getHeaders, showError]);

  // ステータス×ロール データ取得
  const fetchStatusTables = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await fetch(`${API_URL}/api/projects/${projectId}/table-statuses`, {
        headers: getHeaders(),
      });
      if (!res.ok) throw new Error(await responseMessage(res, '時間をおいて、もう一度お試しください'));
      setStatusTables(await res.json());
    } catch (err) {
      showError(err, 'ステータスを読み込めませんでした');
    } finally {
      setStatusLoading(false);
    }
  }, [projectId, getHeaders, showError]);

  // 書き込みの共通処理。サーバが断ったときは理由つきで失敗させる
  const send = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${API_URL}/api${path}`, {
      method,
      headers: getHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new Error(await responseMessage(res, '時間をおいて、もう一度お試しください'));
  };

  useEffect(() => {
    if (mode === 'api-roles') fetchApiEndpoints();
    if (mode === 'status-roles') fetchStatusTables();
  }, [mode, fetchApiEndpoints, fetchStatusTables]);

  // API×ロールの allowed トグル
  const toggleApiRole = async (endpoint: ApiEndpoint, roleId: string) => {
    if (!canEdit) return;
    const current = endpoint.rolePermissions?.find((p) => p.roleId === roleId)?.allowed ?? false;
    // 楽観的更新
    setApiEndpoints((prev) =>
      prev.map((e) => {
        if (e.id !== endpoint.id) return e;
        const perms = e.rolePermissions ? [...e.rolePermissions] : [];
        const idx = perms.findIndex((p) => p.roleId === roleId);
        if (idx >= 0) perms[idx] = { ...perms[idx], allowed: !current };
        else perms.push({ roleId, allowed: !current });
        return { ...e, rolePermissions: perms };
      }),
    );
    try {
      await send('PUT', `/api-endpoints/${endpoint.id}/roles/${roleId}`, { allowed: !current });
    } catch (err) {
      showError(err, '保存できませんでした');
      fetchApiEndpoints();
    }
  };

  // ステータス×ロールの operations を保存
  const saveStatusRoleOps = async (statusId: string, roleId: string, operations: string[]) => {
    if (!canEdit) return;
    // 楽観的更新
    setStatusTables((prev) =>
      prev.map((t) => ({
        ...t,
        statuses: (t.statuses || []).map((s) => {
          if (s.id !== statusId) return s;
          const perms = s.rolePermissions ? [...s.rolePermissions] : [];
          const idx = perms.findIndex((p) => p.roleId === roleId);
          if (idx >= 0) perms[idx] = { ...perms[idx], operations };
          else perms.push({ roleId, operations });
          return { ...s, rolePermissions: perms };
        }),
      })),
    );
    try {
      await send('PUT', `/statuses/${statusId}/roles/${roleId}`, { operations });
    } catch (err) {
      showError(err, '保存できませんでした');
      fetchStatusTables();
    }
  };

  // テーブルにステータスを追加
  const addStatus = async (tableId: string) => {
    if (!canEdit) return;
    const value = (newStatus[tableId] || '').trim();
    if (!value) return;
    try {
      await send('POST', `/tables/${tableId}/statuses`, { value });
      setNewStatus((prev) => ({ ...prev, [tableId]: '' }));
      await fetchStatusTables();
    } catch (err) {
      showError(err, 'ステータスを追加できませんでした');
    }
  };

  // (tableId, roleId) → 操作集合
  const opsByTableRole = useMemo(() => {
    const m = new Map<string, Set<Op>>();
    for (const a of aggs) {
      const k = `${a.tableId}:${a.roleId}`;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k)!.add(a.operation);
    }
    return m;
  }, [aggs]);

  // (tableId, flowId) → 操作集合（デバッグ用）
  const opsByTableFlow = useMemo(() => {
    const m = new Map<string, Set<Op>>();
    for (const a of aggs) {
      const fid = a.flowId ?? UNASSIGNED_FLOW;
      const k = `${a.tableId}:${fid}`;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k)!.add(a.operation);
    }
    return m;
  }, [aggs]);

  const tableName = (t: Table) => t.displayName || t.name;

  // 機能一覧（埋まったマス → 「{ロール}が{エンティティ}を{操作}する」）
  const featureList = useMemo(() => {
    const out: { role: string; table: string; op: Op }[] = [];
    for (const t of tables) {
      for (const r of roles) {
        const set = opsByTableRole.get(`${t.id}:${r.id}`);
        if (!set) continue;
        for (const op of OPS) if (set.has(op)) out.push({ role: r.name, table: tableName(t), op });
      }
    }
    return out;
  }, [tables, roles, opsByTableRole]);

  // 権限チェック（見直しどころ）
  const warnings = useMemo(() => {
    const w: { level: 'error' | 'warn'; text: string }[] = [];
    for (const t of tables) {
      let anyWrite = false;
      const deleteRoles: Role[] = [];
      for (const r of roles) {
        const set = opsByTableRole.get(`${t.id}:${r.id}`);
        if (!set) continue;
        if (set.has('CREATE') || set.has('UPDATE')) anyWrite = true;
        if (set.has('DELETE')) deleteRoles.push(r);
        // 外部ロール(OTHER)の書込/削除
        if (r.type === 'OTHER' && (set.has('CREATE') || set.has('UPDATE') || set.has('DELETE'))) {
          w.push({ level: 'warn', text: `「${tableName(t)}」を、外部ロール「${r.name}」が書き換えられます。自社の分だけなど、触れる範囲を決めていますか？` });
        }
      }
      const hasAnyMapping = roles.some((r) => opsByTableRole.has(`${t.id}:${r.id}`));
      if (hasAnyMapping && !anyWrite) {
        w.push({ level: 'error', text: `「${tableName(t)}」は、誰も作成・更新できません（参照のみ）。データがどこで作られるかを確かめてください。` });
      }
      if (deleteRoles.length > 1) {
        w.push({ level: 'warn', text: `「${tableName(t)}」を ${deleteRoles.length} つのロール（${deleteRoles.map((r) => r.name).join('・')}）が削除できます。管理者だけに絞れませんか？` });
      }
    }
    return w;
  }, [tables, roles, opsByTableRole]);

  const openEdit = (t: Table, r: Role) => {
    if (!canEdit) return;
    const set = opsByTableRole.get(`${t.id}:${r.id}`) ?? new Set<Op>();
    setEdit({
      tableId: t.id,
      tableName: tableName(t),
      roleId: r.id,
      roleName: r.name,
      ops: { CREATE: set.has('CREATE'), READ: set.has('READ'), UPDATE: set.has('UPDATE'), DELETE: set.has('DELETE') },
    });
  };

  const handleSave = async () => {
    if (!canEdit) return;
    if (!edit) return;
    const table = tables.find((t) => t.id === edit.tableId);
    const firstColumn = table?.columns?.[0];
    if (!firstColumn) {
      toast({
        title: 'このテーブルにはカラムがありません',
        description: '先にデータカタログでカラムを追加してください。',
        variant: 'destructive',
      });
      return;
    }
    setSaving(true);
    try {
      const plan = planCellChange(aggs, edit.tableId, edit.roleId, edit.ops);
      for (const operation of plan.create) {
        await send('POST', '/tables/crud-mappings', { columnId: firstColumn.id, operation, roleId: edit.roleId });
      }
      for (const id of plan.remove) await send('DELETE', `/tables/crud-mappings/${id}`);
      setEdit(null);
    } catch (err) {
      showError(err, '保存できませんでした');
    } finally {
      // 途中で失敗したときも、保存できたところまでを表に反映する
      await fetchData();
      setSaving(false);
    }
  };

  // キーボードショートカット
  useKeyboardShortcuts([
    ...MODES.map((m, i) => ({ combo: String(i + 1), handler: () => changeMode(m.key) })),
    {
      // マスの編集を開いていれば保存（ブラウザの保存を抑止）
      combo: 'mod+s',
      handler: () => {
        if (edit && !saving) handleSave();
      },
    },
    { combo: 'shift+/', handler: () => setHowToOpen(true) },
  ]);

  const canShow = tables.length > 0 && roles.length > 0;
  const catalogLink = (id: string, name: string) => (
    <Link href={`/dashboard/projects/${projectId}/catalog/${id}`} className="hover:text-blue-600 hover:underline">
      {name}
    </Link>
  );
  const outside = (r: Role) => r.type === 'OTHER' && <span className="ml-1 text-[10px] font-normal text-rose-600">外部</span>;
  const roleColumns: MatrixColumn[] = roles.map((r) => ({ id: r.id, color: r.color, label: <>{r.name}{outside(r)}</> }));

  const crudCell = (t: Table, r: Role) => (
    <Cell key={`${t.id}:${r.id}`} label={`${tableName(t)}：${r.name}`} onClick={canEdit ? () => openEdit(t, r) : undefined}>
      <CrudBadges set={opsByTableRole.get(`${t.id}:${r.id}`)} />
    </Cell>
  );

  // 表の代わりに見る一覧（あるのは最初の2つの見方だけ）
  const listTab =
    mode === 'features'
      ? { label: '機能一覧', count: featureList.length }
      : mode === 'permissions'
        ? { label: '権限チェック', count: warnings.length }
        : null;

  const renderView = () => {
    if (mode === 'features' && showList) {
      return featureList.length > 0 ? (
        <ul className="grid h-full auto-rows-min grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-6 gap-y-1 overflow-y-auto p-4 text-sm text-gray-700">
          {featureList.map((f, idx) => (
            <li key={idx} className="flex items-center gap-2">
              <span className={cn(BADGE, 'shrink-0', OP_COLOR[f.op])}>{OP_LETTER[f.op]}</span>
              <span><b>{f.role}</b>が<b>{f.table}</b>を{OP_LABEL[f.op]}する</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty text="表のマスを埋めると、ここに機能の一覧ができます。" />
      );
    }
    if (mode === 'permissions' && showList) {
      return warnings.length > 0 ? (
        <ul className="h-full space-y-2 overflow-y-auto p-4 text-sm text-gray-800">
          {warnings.map((wn, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <AlertTriangle
                aria-label={wn.level === 'error' ? '要対応' : '確認'}
                className={cn('mt-0.5 h-4 w-4 shrink-0', wn.level === 'error' ? 'text-rose-600' : 'text-amber-500')}
              />
              <span>{wn.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <Empty text="見直しが必要な権限は見つかりませんでした。" />
      );
    }
    if (mode === 'features') {
      return (
        <Matrix corner="テーブル ＼ ロール" columns={roleColumns}>
          {tables.map((t) => (
            <tr key={t.id} className="group/row">
              <RowHead>{catalogLink(t.id, tableName(t))}</RowHead>
              {roles.map((r) => crudCell(t, r))}
            </tr>
          ))}
        </Matrix>
      );
    }
    if (mode === 'permissions') {
      return (
        <Matrix corner="ロール ＼ テーブル" columns={tables.map((t) => ({ id: t.id, label: tableName(t) }))}>
          {roles.map((r) => (
            <tr key={r.id} className="group/row">
              <RowHead>{r.name}{outside(r)}</RowHead>
              {tables.map((t) => crudCell(t, r))}
            </tr>
          ))}
        </Matrix>
      );
    }
    if (mode === 'debug') {
      const columns: MatrixColumn[] = [
        ...flows.map((f) => ({
          id: f.id,
          label: <>{f.name}{f.kind === 'TOBE' && <span className="ml-1 text-[10px] text-emerald-700">TOBE</span>}</>,
        })),
        { id: UNASSIGNED_FLOW, label: <span className="font-normal text-gray-500">未割当</span> },
      ];
      return (
        <Matrix corner="テーブル ＼ 業務" columns={columns}>
          {tables.map((t) => (
            <tr key={t.id} className="group/row">
              <RowHead>{catalogLink(t.id, tableName(t))}</RowHead>
              {columns.map((c) => (
                <Cell key={c.id}>
                  <CrudBadges set={opsByTableFlow.get(`${t.id}:${c.id}`)} />
                </Cell>
              ))}
            </tr>
          ))}
        </Matrix>
      );
    }
    if (mode === 'api-roles') {
      if (apiLoading && apiEndpoints.length === 0) return SPINNER;
      if (apiEndpoints.length === 0) {
        return (
          <Empty text="API がまだありません。GitHub 連携や AI 抽出で取り込めます。">
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/projects/${projectId}/integrations`}>連携・抽出へ</Link>
            </Button>
          </Empty>
        );
      }
      return (
        <Matrix corner="API ＼ ロール" columns={roleColumns}>
          {apiEndpoints.map((e) => (
            <tr key={e.id} className="group/row">
              <RowHead wide>
                <span className="flex items-start gap-2">
                  <span className={cn(BADGE, 'shrink-0 text-[10px]', METHOD_COLOR[e.method.toUpperCase()] || 'bg-gray-100 text-gray-600')}>
                    {e.method.toUpperCase()}
                  </span>
                  <span className="break-all pt-0.5 font-mono">{e.path}</span>
                </span>
                {e.summary && <span className="mt-0.5 block text-[11px] font-normal text-gray-500">{e.summary}</span>}
              </RowHead>
              {roles.map((r) => {
                const allowed = e.rolePermissions?.find((p) => p.roleId === r.id)?.allowed ?? false;
                return (
                  <Cell
                    key={r.id}
                    label={`${e.path}：${r.name}`}
                    pressed={allowed}
                    onClick={canEdit ? () => void toggleApiRole(e, r.id) : undefined}
                  >
                    {allowed ? <span title="許可" className="text-emerald-600">●</span> : NONE}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </Matrix>
      );
    }
    if (statusLoading && statusTables.length === 0) return SPINNER;
    return (
      <Matrix corner="ステータス ＼ ロール" columns={roleColumns}>
        {statusTables.map((t) => {
          const name = t.displayName || t.name;
          const statuses = [...(t.statuses || [])].sort((a, b) => a.order - b.order);
          return (
            <Fragment key={t.id}>
              {/* テーブルごとの見出し。ステータスはここから足す */}
              <tr>
                <th scope="rowgroup" colSpan={roles.length + 1} className="border-b border-r border-gray-200 bg-gray-50 p-0 text-left text-xs font-semibold text-gray-900">
                  <div className="sticky left-0 flex w-fit max-w-[100vw] flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1">
                    <span className="break-words sm:w-48">{catalogLink(t.id, name)}</span>
                    {canEdit ? (
                      <span className="flex items-center gap-1">
                        <input
                          type="text"
                          aria-label={`${name}にステータスを追加`}
                          value={newStatus[t.id] || ''}
                          onChange={(ev) => setNewStatus((prev) => ({ ...prev, [t.id]: ev.target.value }))}
                          // 日本語の変換を確定する Enter では足さない
                          onKeyDown={(ev) => { if (ev.key === 'Enter' && !ev.nativeEvent.isComposing) void addStatus(t.id); }}
                          placeholder="＋ ステータスを追加"
                          className="h-7 w-44 rounded border border-transparent bg-transparent px-2 text-xs font-normal placeholder:text-gray-500 hover:border-gray-300 hover:bg-white focus:border-blue-400 focus:bg-white focus:outline-none"
                        />
                        {(newStatus[t.id] || '').trim() && (
                          <Button size="sm" variant="outline" onClick={() => void addStatus(t.id)} className="h-7 px-2 text-xs">
                            <Plus className="mr-1 h-3.5 w-3.5" />追加
                          </Button>
                        )}
                      </span>
                    ) : (
                      statuses.length === 0 && <span className="font-normal text-gray-500">ステータスはありません</span>
                    )}
                  </div>
                </th>
              </tr>
              {statuses.map((s) => (
                <tr key={s.id} className="group/row">
                  <RowHead>{s.label || s.value}</RowHead>
                  {roles.map((r) => {
                    const ops = s.rolePermissions?.find((p) => p.roleId === r.id)?.operations ?? [];
                    const badges = ops.length > 0
                      ? ops.map((op) => <span key={op} className={cn(BADGE, STATUS_OP_COLOR[op] || 'bg-gray-100 text-gray-600')}>{op}</span>)
                      : NONE;
                    if (!canEdit) return <Cell key={r.id}>{badges}</Cell>;
                    return (
                      <td key={r.id} className={CELL}>
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger aria-label={`${s.label || s.value}：${r.name}`} className={cn(FILL, 'hover:bg-blue-50 data-[state=open]:bg-blue-50')}>
                            {badges}
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="center" className="bg-white">
                            {STATUS_OPS.map((op) => (
                              <DropdownMenuCheckboxItem
                                key={op}
                                checked={ops.includes(op)}
                                // 続けて選べるよう、メニューは開いたままにする
                                onSelect={(ev) => ev.preventDefault()}
                                onCheckedChange={(on) => void saveStatusRoleOps(s.id, r.id, on ? [...ops, op] : ops.filter((o) => o !== op))}
                              >
                                {STATUS_OP_LABEL[op]}
                              </DropdownMenuCheckboxItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </Fragment>
          );
        })}
      </Matrix>
    );
  };

  return (
    <CanvasPage
      title="CRUD表"
      help="データ（テーブル）を、どのロール・どの業務が作成(C)・参照(R)・更新(U)・削除(D)できるかをまとめる表です。機能の抜けや、権限の決め忘れを見つけるのに使います。"
      backHref={`/dashboard/projects/${projectId}`}
      backLabel="プロジェクトへ戻る"
      tabs={
        <div role="group" aria-label="見方の切り替え" className={cn(SEGMENTED, 'order-last max-w-full overflow-x-auto lg:order-none')}>
          {MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={mode === m.key}
              title={m.hint}
              onClick={() => changeMode(m.key)}
              className={segmentClass(mode === m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
      }
      actions={
        <>
          <HowToPanel
            title="CRUD表の使い方"
            open={howToOpen}
            onOpenChange={setHowToOpen}
            steps={[
              '上の帯で5つの見方を切り替えます。',
              '「機能の洗い出し」と「ロール×CRUD」では、マスを押して、できる操作を選んで保存します。',
              '「機能の洗い出し」の「機能一覧」には、埋めたマスから作った機能の一覧が出ます。要件の抜けを確かめるのに使います。',
              '「ロール×CRUD」の「権限チェック」には、誰も作れないデータ、外部の人が書き換えられるデータ、削除できる人が多いデータが出ます。',
              '「業務×CRUD」では、テーブルを変えたときに影響する業務が分かります。',
              '「API×ロール」では、マスを押すたびに、呼び出しの許可（●）が切り替わります。API は GitHub 連携や AI 抽出で入ります。',
              '「ステータス×ロール」では、テーブルごとに申請中・承認済などの状態を足し、マスを押して許可する操作を選びます。',
            ]}
            shortcuts={[
              { keys: '1〜5', desc: '見方を左から順に切り替え' },
              { keys: '⌘/Ctrl+S', desc: 'マスの編集中なら保存' },
              { keys: 'Esc', desc: '編集を閉じる' },
              { keys: 'Shift+/（?）', desc: 'この操作方法を開く' },
            ]}
          />
          <ManualButton feature="crud-matrix" />
          <FeatureSectionIo
            projectId={projectId}
            sectionKey="cruoa"
            label="CRUD表（CRUOA）"
            canEdit={canEdit}
            onDone={() => {
              void fetchData();
              void fetchApiEndpoints();
              void fetchStatusTables();
            }}
          />
        </>
      }
    >
      {canShow && (
        <CanvasToolbar>
          {listTab && (
            <div role="group" aria-label="表と一覧の切り替え" className={SEGMENTED}>
              <button type="button" aria-pressed={!showList} onClick={() => setShowList(false)} className={segmentClass(!showList)}>
                表
              </button>
              <button type="button" aria-label={`${listTab.label} ${listTab.count}件`} aria-pressed={showList} onClick={() => setShowList(true)} className={segmentClass(showList)}>
                {listTab.label}
                <span className="tabular-nums text-gray-500">{listTab.count}</span>
              </button>
            </div>
          )}
          {!(mode === 'permissions' && showList) && (
            <span className="flex items-center gap-2 whitespace-nowrap px-1.5 text-xs text-gray-600">
              {mode === 'api-roles' ? (
                <span><span className="mr-1 text-emerald-600">●</span>許可</span>
              ) : (
                OPS.map((op) => (
                  <span key={op} title={OP_LABEL[op]}>
                    <span className={cn('mr-0.5 rounded px-1 font-bold', OP_COLOR[op])}>{OP_LETTER[op]}</span>
                    <span className="hidden 2xl:inline">{OP_LABEL[op]}</span>
                  </span>
                ))
              )}
            </span>
          )}
        </CanvasToolbar>
      )}

      {loading ? (
        SPINNER
      ) : canShow ? (
        renderView()
      ) : (
        <Empty text="CRUD表を出すには、先にテーブルとロールを作ってください。">
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/projects/${projectId}/catalog`}>データカタログへ</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/dashboard/projects/${projectId}/roles`}>ロール管理へ</Link>
            </Button>
          </div>
        </Empty>
      )}

      {/* マスの編集 */}
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-gray-900">CRUD権限を編集</DialogTitle>
          </DialogHeader>
          {edit && (
            <div className="space-y-4 py-2">
              <div className="text-sm text-gray-600">
                <b className="text-gray-900">{edit.roleName}</b> が <b className="text-gray-900">{edit.tableName}</b> に対してできる操作:
              </div>
              <div className="grid grid-cols-2 gap-2">
                {OPS.map((op) => (
                  <label key={op} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-200 cursor-pointer hover:bg-gray-50">
                    <input
                      type="checkbox"
                      checked={edit.ops[op]}
                      onChange={(e) => setEdit({ ...edit, ops: { ...edit.ops, [op]: e.target.checked } })}
                    />
                    <span className={`inline-flex w-5 h-5 items-center justify-center rounded text-[11px] font-bold ${OP_COLOR[op]}`}>{OP_LETTER[op]}</span>
                    <span className="text-sm text-gray-700">{OP_LABEL[op]}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-gray-500">テーブル全体の権限として保存します。</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEdit(null)} disabled={saving}>キャンセル</Button>
            <Button onClick={handleSave} disabled={saving} className="bg-blue-600 hover:bg-blue-700">
              {saving && <Loader2 className="w-4 h-4 mr-1 animate-spin" />}保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CanvasPage>
  );
}
