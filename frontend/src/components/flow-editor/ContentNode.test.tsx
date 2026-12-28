import { fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { describe, expect, it, vi } from 'vitest';
import { ContentNode } from './SwimlaneCanvas';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useParams: () => ({}) }));

const show = (ntype: string, props: { selected?: boolean; label?: string } = {}) =>
  render(
    <ReactFlowProvider>
      <ContentNode id="n1" selected={props.selected} data={{ label: props.label ?? '在庫はある？', ntype } as never} />
    </ReactFlowProvider>,
  );

describe('業務フローの工程の形', () => {
  it('分岐はひし形で描き、名前も出す', () => {
    const { container } = show('DECISION');
    expect(screen.getByTestId('decision-diamond').querySelector('polygon')).toHaveAttribute('points', '50,0 100,50 50,100 0,50');
    expect(screen.getByText('在庫はある？')).toBeInTheDocument();
    // 四角の枠は残さない
    expect(container.querySelector('.rounded-lg.border-2')).toBeNull();
  });

  it.each(['PROCESS', 'START', 'END', 'SYSTEM_INTEGRATION', 'MANUAL_OPERATION', 'DATA_STORE'])('%s は今までどおり四角', (type) => {
    const { container } = show(type);
    expect(screen.queryByTestId('decision-diamond')).toBeNull();
    expect(container.querySelector('.rounded-lg.border-2')).not.toBeNull();
  });

  it('接続点をひし形の4つの頂点に置き、矢印の両端に使える', () => {
    const { container } = show('DECISION');
    const shape = screen.getByTestId('decision-diamond').parentElement!;
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(shape.querySelectorAll(`:scope > .react-flow__handle-${side}`)).toHaveLength(2);
    }
    expect(container.querySelectorAll('.react-flow__handle')).toHaveLength(8);
  });

  it('枠が小さくても名前が入る大きさを確保し、長い名前は全文を出せる', () => {
    show('DECISION', { label: '発注金額が十万円以上、または新しい仕入先か' });
    const shape = screen.getByTestId('decision-diamond').parentElement!;
    expect(shape.className).toContain('-translate-x-1/2');
    expect(screen.getByTitle('発注金額が十万円以上、または新しい仕入先か')).toBeInTheDocument();
  });

  it('色は属性で指定する（クラスだと画像出力で真っ黒になる）', () => {
    show('DECISION');
    const shape = screen.getByTestId('decision-diamond').querySelector('polygon')!;
    expect(shape.getAttribute('fill')).toMatch(/^#/);
    expect(shape.getAttribute('stroke')).toMatch(/^#/);
  });

  it('選ぶと青い縁が付く', () => {
    show('DECISION', { selected: true });
    expect(screen.getByTestId('decision-diamond').querySelectorAll('polygon')).toHaveLength(2);
  });
});

describe('印の多い工程', () => {
  it('画面・詳細フロー・連携の印があっても、名前の場所をゆずらない', () => {
    render(
      <ReactFlowProvider>
        <ContentNode
          id="n1"
          data={
            {
              label: '見積を作る',
              ntype: 'PROCESS',
              hasChildFlow: true,
              hasLinks: true,
              screens: [{ slug: '/quotes', label: '見積の作成と確認', imageUrl: null }],
            } as never
          }
        />
      </ReactFlowProvider>,
    );
    // 縦に並ぶ箱の中で、縮んで消えない
    expect(screen.getByText('見積を作る')).toHaveClass('shrink-0');
    // 印は折り返さない（折り返すと高くなり、名前を押し出す）
    expect(screen.getByText('詳細フロー')).toHaveClass('whitespace-nowrap');
    expect(screen.getByText('連携')).toHaveClass('whitespace-nowrap');
  });
});

describe('印のある工程の長い名前', () => {
  const show = (label: string, hasChildFlow: boolean) =>
    render(
      <ReactFlowProvider>
        <ContentNode id="n1" data={{ label, ntype: 'PROCESS', hasChildFlow } as never} />
      </ReactFlowProvider>,
    );

  it('2行になる名前は、印と合わせて枠に収まるように小さくする', () => {
    show('STEP5 品質管理・KIKANへの登録', true);
    expect(screen.getByText('STEP5 品質管理・KIKANへの登録')).toHaveClass('text-xs');
  });

  it('1行の名前や、印の無い工程は、もとの大きさのまま', () => {
    show('見積を作る', true);
    show('STEP5 品質管理・KIKANへの登録', false);
    expect(screen.getByText('見積を作る')).toHaveClass('text-sm');
    expect(screen.getByText('STEP5 品質管理・KIKANへの登録')).toHaveClass('text-sm');
  });
});

describe('画面の画像を横に並べた工程', () => {
  const shots = [
    { id: 'a', url: 'https://blob/a.png', title: 'S-01 注文一覧' },
    { id: 'b', url: 'https://blob/b.png', title: 'S-01 注文一覧（空のとき）' },
  ];
  const showShots = (ntype: string, onOpenShots = vi.fn(), onClick = vi.fn()) => ({
    onOpenShots,
    onClick,
    ...render(
      <ReactFlowProvider>
        <div data-testid="node" onClick={onClick}>
          <ContentNode
            id="n1"
            data={{ label: '注文を見る', ntype, shots, boxSize: { width: 156, height: 52 }, onOpenShots } as never}
          />
        </div>
      </ReactFlowProvider>,
    ),
  });

  it('先頭の画像・画面名・枚数を出し、押すと工程を選ばずに全画面を開く', () => {
    const { onOpenShots, onClick } = showShots('PROCESS');
    expect(screen.getByText('注文を見る')).toBeInTheDocument();
    expect(screen.getByRole('img')).toHaveAttribute('src', 'https://blob/a.png');
    expect(screen.getByText('S-01 注文一覧')).toBeInTheDocument();
    expect(screen.getByText('2枚')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /全画面で表示/ }));
    expect(onOpenShots).toHaveBeenCalledWith('n1');
    expect(onClick).not.toHaveBeenCalled();
  });

  it.each(['PROCESS', 'DECISION'])('%s の矢印は、箱ではなく箱と画像を合わせた外枠に付く', (ntype) => {
    const { container } = showShots(ntype);
    const frame = screen.getByTestId('node-with-shots');
    expect(frame.querySelectorAll(':scope > .react-flow__handle')).toHaveLength(8);
    expect(container.querySelectorAll('.react-flow__handle')).toHaveLength(8);
  });
});
