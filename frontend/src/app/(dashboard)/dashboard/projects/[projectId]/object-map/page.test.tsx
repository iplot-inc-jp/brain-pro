import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import ObjectMapPage from './page';

vi.mock('next/navigation', () => ({ useParams: () => ({ projectId: 'p1' }) }));
vi.mock('@/components/ui/use-toast', () => ({ toast: vi.fn(), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/prompts/ai-model-select', () => ({ AiModelSelect: () => null }));

const object = (id: string, name: string, subProjectId: string | null = null) => ({
  id, name, projectId: 'p1', description: null, color: null, subProjectId,
  positionX: 0, positionY: 0, order: 0, tables: [], dfdNodes: [], updatedAt: '',
});
const relation = {
  id: 'r1', projectId: 'p1', sourceObjectId: 'o1', targetObjectId: 'o2', cardinality: 'ONE_TO_MANY',
  label: '注文を出す', description: null, pathStyle: null, sourceHandle: null, targetHandle: null,
};
const job = (over: object) => ({
  id: 'j1', type: 'AI_MERMAID_OBJECTMAP', status: 'SUCCEEDED', error: null, progress: 100, attempts: 1,
  createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(), ...over,
});

let calls: string[];
let jobs: object[];
let objects: object[];
beforeEach(() => {
  calls = [];
  jobs = [];
  objects = [object('o1', '顧客', 's1'), object('o2', '受注')];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = String(url).replace(/^.*\/api\//, '').replace(/\?.*$/, '');
      calls.push(`${init?.method ?? 'GET'} ${path}`);
      const body = path.endsWith('/import-from-dfd')
        ? { created: 1, linked: 0 }
        : path.startsWith('jobs/')
          ? jobs[0]
          : path.endsWith('/jobs')
            ? jobs
            : path.includes('sub-projects')
              ? [{ id: 's1', name: '販売', order: 0, parentId: null }]
              : /object-graph|data-objects$/.test(path)
                ? { objects, relations: [relation] }
                : [];
      return new Response(JSON.stringify(body));
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const show = async (canEdit = true) => {
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <ObjectMapPage />
    </ReadOnlyProvider>,
  );
  await screen.findByRole('button', { name: '囲みを隠す' });
};
const bar = () => within(screen.getByRole('banner'));

describe('オブジェクト関係性マップ', () => {
  it('ふだんは図だけを見せ、一覧は上のタブで切り替える', async () => {
    await show();
    expect(bar().getByRole('heading', { name: 'オブジェクト関係性マップ' })).toBeInTheDocument();
    expect(bar().getByRole('button', { name: '図', pressed: true })).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('バックグラウンド処理')).toBeNull();

    await userEvent.click(bar().getByRole('button', { name: 'オブジェクト' }));
    expect(within(screen.getByRole('table')).getByDisplayValue('顧客')).toBeInTheDocument();
    await userEvent.click(bar().getByRole('button', { name: '関係線' }));
    expect(within(screen.getByRole('table')).getByDisplayValue('注文を出す')).toBeInTheDocument();
    await userEvent.click(bar().getByRole('button', { name: '領域' }));
    expect(screen.getByRole('region', { name: '領域ごとのオブジェクト' })).toHaveTextContent('販売');
  });

  it('よく使う道具は帯に、取り込みとAIでの生成は「…」に置く', async () => {
    await show();
    for (const name of ['オブジェクト追加', '関係線を追加', '付箋', 'メモ', '囲みを追加']) {
      expect(bar().getByRole('button', { name })).toBeInTheDocument();
    }
    await userEvent.click(bar().getByRole('button', { name: 'その他の操作' }));
    expect(await screen.findByRole('menuitem', { name: /AIで生成/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /DFDのデータストアから取り込む/ }));
    await waitFor(() => expect(calls.some((c) => /^POST .*import-from-dfd$/.test(c))).toBe(true));
  });

  it('オブジェクトの一覧で行を選ぶと、詳細が横に開く', async () => {
    await show();
    await userEvent.click(bar().getByRole('button', { name: 'オブジェクト' }));
    await userEvent.click(screen.getAllByText('テーブル 0')[0]);
    expect(screen.getByRole('complementary', { name: 'オブジェクトの詳細' })).toHaveTextContent('顧客');
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('編集できない人には、足す・消す・取り込むボタンを出さない', async () => {
    await show(false);
    expect(bar().queryByRole('button', { name: 'オブジェクト追加' })).toBeNull();
    await userEvent.click(bar().getByRole('button', { name: 'その他の操作' }));
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: /AIで生成|取り込む/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await userEvent.click(bar().getByRole('button', { name: 'オブジェクト' }));
    expect(screen.queryByRole('button', { name: 'オブジェクト追加' })).toBeNull();
    expect(screen.getByDisplayValue('顧客')).toBeDisabled();
    // userEvent は disabled な fieldset の中を一切押せないため、ブラウザと同じく行へ直接届ける
    fireEvent.click(screen.getAllByText('テーブル 0')[0]);
    const detail = within(screen.getByRole('complementary', { name: 'オブジェクトの詳細' }));
    expect(detail.getByDisplayValue('顧客')).toBeDisabled();
    expect(detail.queryByRole('button', { name: 'オブジェクトを削除' })).toBeNull();
    await userEvent.click(detail.getByRole('button', { name: '詳細を閉じる' }));
    expect(screen.queryByRole('complementary', { name: 'オブジェクトの詳細' })).toBeNull();
  });

  it('AIでの生成が動いているあいだだけ、1行で知らせる', async () => {
    jobs = [job({ status: 'RUNNING', progress: 40, finishedAt: null })];
    await show();
    expect(await screen.findByText(/AIがマップを作っています（40%）/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '処理状況を見る' })).toHaveAttribute('href', '/dashboard/projects/p1/jobs');
  });

  it('直前の生成が失敗していたら理由を出し、閉じられる', async () => {
    jobs = [job({ status: 'FAILED', error: '混み合っています' })];
    await show();
    expect(await screen.findByRole('alert')).toHaveTextContent('混み合っています');
    await userEvent.click(screen.getByRole('button', { name: 'お知らせを閉じる' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('前の日より古い失敗は出さない', async () => {
    jobs = [job({ status: 'FAILED', error: '混み合っています', createdAt: '2020-01-01T00:00:00Z' })];
    await show();
    await waitFor(() => expect(calls).toContain('GET projects/p1/jobs'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('オブジェクトがまだ無いときは、最初の作り方を見せる', async () => {
    objects = [];
    render(<ObjectMapPage />);
    expect(await screen.findByText(/オブジェクトはまだありません/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'DFDのデータストアから取り込む' })).toBeInTheDocument();
  });
});
