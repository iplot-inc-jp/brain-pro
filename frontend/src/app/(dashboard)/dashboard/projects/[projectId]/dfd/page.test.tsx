import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import type { DfdCanvasProps } from '@/components/dfd/DfdCanvas';
import ProjectDfdPage from './page';

const { nav, canvas, io } = vi.hoisted(() => ({
  nav: { push: vi.fn(), query: '' },
  canvas: { props: null as unknown },
  io: { props: null as unknown },
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  useRouter: () => ({ push: nav.push }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));
// jsdom では図を描けないため、キャンバスに渡した内容だけを見る
vi.mock('@/components/dfd/DfdCanvas', () => ({
  DfdCanvas: (props: DfdCanvasProps) => {
    canvas.props = props;
    return <div data-testid="canvas">{props.diagram.title}</div>;
  },
}));
vi.mock('@/components/io/ExportImportButton', () => ({
  ExportImportButton: (props: unknown) => {
    io.props = props;
    return null;
  },
}));
vi.mock('@/components/dfd/InformationTypeRegistry', () => ({ InformationTypeRegistry: () => null }));
vi.mock('@/components/share/ShareLinkDialog', () => ({ ShareLinkDialog: () => null }));
vi.mock('@/components/ui/manual-dialog', () => ({ ManualButton: () => null }));

const node = { id: 'n1', kind: 'FUNCTION', label: '受注', number: '1-1', positionX: 0, positionY: 0 };
const project = { id: 'd-all', projectId: 'p1', flowId: null, title: '全体の図', nodes: [{ ...node, refFlowId: 'f1' }], flows: [], unlinkedDataStoreCount: 0 };
const detail = { ...project, id: 'd-f1', flowId: 'f1', title: '受注の図', nodes: [node] };
const extra = { ...project, id: 'd-x1', kind: 'EXTRA', title: '基幹まわり', nodes: [] };
const list = [
  { id: 'd-all', kind: 'MAIN', title: '全体の図', flowId: null, flowName: null, nodeCount: 1 },
  { id: 'd-x1', kind: 'EXTRA', title: '基幹まわり', flowId: null, flowName: null, nodeCount: 0 },
  { id: 'd-f1', kind: 'FLOW', title: '受注の図', flowId: 'f1', flowName: '受注', nodeCount: 1 },
];

let calls: string[];
let bodies: Record<string, unknown>;
beforeEach(() => {
  calls = [];
  bodies = {};
  nav.push.mockClear();
  nav.query = '';
  canvas.props = null;
  io.props = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^.*\/api\//, '');
      const call = `${init?.method ?? 'GET'} ${path}`;
      calls.push(call);
      if (init?.body) bodies[call] = JSON.parse(String(init.body));
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      const body = path.endsWith('/annotations')
        ? []
        : path === 'projects/p1/dfd-diagrams'
          ? init?.method === 'POST'
            ? { ...extra, id: 'd-new' }
            : list
          : path.startsWith('dfd-diagrams/d-x1')
            ? extra
        : path.startsWith('business-flows/f1/dfd')
          ? detail
          : path.startsWith('projects/p1/dfd')
            ? project
            : { objects: [], relations: [] };
      return new Response(JSON.stringify(body));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const page = (
  <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
    <ProjectDfdPage />
  </ReadOnlyProvider>
);
const props = () => canvas.props as DfdCanvasProps;
const jsonIo = () => io.props as { getExport: () => Promise<unknown>; onImport: (b: unknown) => Promise<unknown> };

describe('DFD', () => {
  it('全体の図で処理を開くと、同じ画面の中でその業務フローの図へ移る', async () => {
    render(page);
    expect(await screen.findByTestId('canvas')).toHaveTextContent('全体の図');
    expect(screen.getByRole('heading', { name: /プロジェクト全体/ })).toBeInTheDocument();
    props().onFunctionOpen?.('f1');
    expect(nav.push).toHaveBeenCalledWith('/dashboard/projects/p1/dfd?flow=f1');
  });

  it('図の一覧を読むたびに、サイドメニューにも知らせる', async () => {
    const heard = vi.fn();
    window.addEventListener('dfd-list', heard);
    render(page);
    await waitFor(() => expect(heard).toHaveBeenCalled());
    window.removeEventListener('dfd-list', heard);
    expect((heard.mock.calls[0][0] as CustomEvent).detail).toEqual({ projectId: 'p1', diagrams: list });
  });

  it('業務フローを指定すると、そのフローの図を読み、全体の図と業務フローへ戻れる', async () => {
    nav.query = 'flow=f1';
    render(page);
    expect(await screen.findByTestId('canvas')).toHaveTextContent('受注の図');
    expect(calls).toContain('GET business-flows/f1/dfd');
    expect(calls).not.toContain('GET projects/p1/dfd');
    expect(screen.getByRole('heading', { name: /受注/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'プロジェクト全体のDFD' })).toHaveAttribute('href', '/dashboard/projects/p1/dfd');
    expect(screen.getByRole('link', { name: '業務フローを開く' })).toHaveAttribute('href', '/dashboard/projects/p1/flows/f1');
  });

  it('業務フローの図では、再生成・書き出し・取り込みもそのフローだけを対象にする', async () => {
    nav.query = 'flow=f1';
    render(page);
    await screen.findByTestId('canvas');
    calls.length = 0;
    await act(async () => {
      await props().onRegenerate?.();
      await jsonIo().getExport();
      await jsonIo().onImport({ version: 1 });
    });
    expect(calls).toEqual([
      'POST business-flows/f1/dfd',
      'GET business-flows/f1/dfd/json',
      'PUT business-flows/f1/dfd/json',
    ]);
  });

  it('追加した図の書き出し・取り込みは、その図だけを対象にする', async () => {
    nav.query = 'diagram=d-x1';
    render(page);
    await screen.findByTestId('canvas');
    calls.length = 0;
    await act(async () => {
      await jsonIo().getExport();
      await jsonIo().onImport({ version: 1 });
    });
    expect(calls).toEqual(['GET dfd-diagrams/d-x1/json', 'PUT dfd-diagrams/d-x1/json']);
  });

  it('図を切り替えると、前の図を残さずに読み直す', async () => {
    nav.query = 'flow=f1';
    const { rerender } = render(page);
    expect(await screen.findByTestId('canvas')).toHaveTextContent('受注の図');
    nav.query = '';
    rerender(
      <ReadOnlyProvider value={{ canEdit: true, level: 'EDIT', loading: false }}>
        <ProjectDfdPage />
      </ReadOnlyProvider>,
    );
    expect(screen.queryByText('受注の図')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('canvas')).toHaveTextContent('全体の図'));
  });

  it('図の名前を押すと、このプロジェクトのDFDが種類ごとに並び、選んだ図へ移る', async () => {
    render(page);
    await screen.findByTestId('canvas');
    await userEvent.click(screen.getByRole('button', { name: /図を切り替える/ }));
    expect(await screen.findByRole('menuitem', { name: /プロジェクト全体/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /受注/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /基幹まわり/ }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/dashboard/projects/p1/dfd?diagram=d-x1'));
  });

  it('新しいDFDは、名前を付けて作ると、その図を開く。いまの図を写すこともできる', async () => {
    render(page);
    await screen.findByTestId('canvas');
    await userEvent.click(screen.getByRole('button', { name: '新しいDFD' }));
    await userEvent.type(await screen.findByLabelText('図の名前'), '外注とのやりとり');
    await userEvent.click(screen.getByRole('radio', { name: /いま開いている図を写す/ }));
    await userEvent.click(screen.getByRole('button', { name: '作る' }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/dashboard/projects/p1/dfd?diagram=d-new'));
    expect(bodies['POST projects/p1/dfd-diagrams']).toEqual({ title: '外注とのやりとり', copyFromId: 'd-all' });
  });

  it('追加したDFDは、空でもすぐ描ける。業務フローからの作り直しは出さない', async () => {
    nav.query = 'diagram=d-x1';
    render(page);
    expect(await screen.findByTestId('canvas')).toHaveTextContent('基幹まわり');
    expect(calls).toContain('GET dfd-diagrams/d-x1');
    expect(calls).not.toContain('GET projects/p1/dfd');
    expect(props().onRegenerate).toBeUndefined();
  });

  it('追加したDFDは、名前の変更と削除ができる。削除は確かめてから行い、全体の図へ戻る', async () => {
    nav.query = 'diagram=d-x1';
    render(page);
    await screen.findByTestId('canvas');
    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: '図の名前を変える' }));
    const name = await screen.findByLabelText('図の名前');
    await userEvent.clear(name);
    await userEvent.type(name, '基幹まわり');
    await userEvent.click(screen.getByRole('button', { name: '変える' }));
    await waitFor(() => expect(bodies['PATCH dfd-diagrams/d-x1']).toEqual({ title: '基幹まわり' }));

    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'この図を削除' }));
    expect(calls).not.toContain('DELETE dfd-diagrams/d-x1');
    await userEvent.click(await screen.findByRole('button', { name: '削除する' }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/dashboard/projects/p1/dfd'));
    expect(calls).toContain('DELETE dfd-diagrams/d-x1');
  });

  it('全体の図と業務フローの図には、名前の変更と削除を出さない', async () => {
    render(page);
    await screen.findByTestId('canvas');
    await userEvent.click(screen.getByRole('button', { name: 'その他の操作' }));
    expect(await screen.findByRole('menuitem', { name: /業務フローから作り直す/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'この図を削除' })).toBeNull();
  });

  it('編集できない人には、新しいDFDのボタンを出さない', async () => {
    render(
      <ReadOnlyProvider value={{ canEdit: false, level: 'VIEW', loading: false }}>
        <ProjectDfdPage />
      </ReadOnlyProvider>,
    );
    await screen.findByTestId('canvas');
    expect(screen.queryByRole('button', { name: '新しいDFD' })).toBeNull();
  });
});
