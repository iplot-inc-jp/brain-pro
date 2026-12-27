import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReadOnlyProvider } from '@/components/read-only-context';
import { openPicker, pickField } from '@/components/ui/pick-field.fixture';
import MeetingDocumentsPage from './page';

const { nav, upload, google } = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = 'client-for-test';
  return { nav: { query: '' }, upload: vi.fn(), google: { denied: false, scope: '' } };
});
// Google の同意画面。押すとすぐに許可（denied なら閉じる）
vi.mock('@react-oauth/google', async () => {
  const { useEffect } = await import('react');
  return {
    GoogleOAuthProvider: ({ children, onScriptLoadSuccess }: { children: React.ReactNode; onScriptLoadSuccess?: () => void }) => {
      useEffect(() => onScriptLoadSuccess?.(), []); // eslint-disable-line react-hooks/exhaustive-deps
      return <>{children}</>;
    },
    hasGrantedAllScopesGoogle: () => true,
    useGoogleLogin: (o: { scope: string; onSuccess: (t: object) => void; onNonOAuthError: (e: object) => void }) => () => {
      google.scope = o.scope;
      if (google.denied) o.onNonOAuthError({ type: 'popup_closed' });
      else o.onSuccess({ access_token: 'google-token', scope: o.scope });
    },
  };
});
vi.mock('next/navigation', () => ({
  useParams: () => ({ projectId: 'p1' }),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.query),
}));
// 本文の編集・Google のプレビューは、ここでは開いた資料の名前だけを見る
vi.mock('next/dynamic', () => ({
  default: () => (props: { doc: { title: string } }) => <div data-testid="pane">{props.doc.title}</div>,
}));
vi.mock('@/lib/upload', () => ({ uploadProjectFile: upload }));

const meetings = [
  { id: 'm1', name: '定例会', order: 0 },
  { id: 'm2', name: '現場ヒアリング', order: 1 },
];
let transcripts: Record<string, string> = {};
const occurrences = [
  { id: 'o0', meetingId: 'm1', title: '第2回 定例会', heldAt: '2026-12-03T01:00:00.000Z', minutes: '・前回の話' },
  { id: 'o1', meetingId: 'm1', title: '第3回 定例会', heldAt: '2026-12-10T01:00:00.000Z', attendees: '山田', minutes: '・在庫の見方を決めた', decisions: '・来月から始める' },
  { id: 'o2', meetingId: 'm2', title: '工場見学', heldAt: '2026-11-02T01:00:00.000Z' },
];
const doc = (over: object) => ({
  id: 'd1',
  projectId: 'p1',
  meetingId: 'm1',
  kind: 'FILE',
  title: '定例資料',
  googleDocUrl: null,
  order: 0,
  roomId: 'r',
  occurrenceId: 'o1',
  file: { attachmentId: 'a1', filename: '定例資料.pdf', mimeType: 'application/pdf', size: 2_500_000, url: '/api/attachments/a1/file' },
  createdAt: '',
  updatedAt: '',
  ...over,
});

let docs: object[];
let googleCalls: { url: string; body: string }[];
let sent: { call: string; body: Record<string, unknown> }[];
beforeEach(() => {
  nav.query = '';
  docs = [];
  sent = [];
  googleCalls = [];
  google.denied = false;
  upload.mockReset();
  upload.mockImplementation(async (_p: string, file: File) => ({ id: `att-${file.name}`, filename: file.name }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith('https://www.googleapis.com/')) {
        googleCalls.push({ url, body: String(init?.body ?? '') });
        return new Response(JSON.stringify(url.includes('/about') ? { user: { emailAddress: 'a@example.co.jp' } } : { id: 'g1', webViewLink: 'https://docs.google.com/document/d/g1/edit' }));
      }
      const path = url.replace(/^.*\/api\//, '');
      if (init?.body) sent.push({ call: `${init.method} ${path}`, body: JSON.parse(String(init.body)) });
      if (init?.method === 'POST' && path === 'projects/p1/meeting-documents') {
        const body = JSON.parse(String(init.body));
        const created = doc({ ...body, id: `d-${sent.length}`, title: body.title ?? '無題' });
        docs = [...docs, created];
        return new Response(JSON.stringify(created));
      }
      const opened = path.startsWith('meeting-occurrences/') && path.split('/')[1];
      const body = opened ? { transcript: transcripts[opened] ?? null } : path.endsWith('/google-share-accounts')
        ? { accounts: [{ kind: 'SERVICE_ACCOUNT', email: 'reader@example.iam.gserviceaccount.com' }] }
        : path.startsWith('projects/p1/meeting-occurrences')
          ? occurrences.map((o) => ({ ...o, hasTranscript: o.id in transcripts }))
          : path.startsWith('projects/p1/meeting-documents')
            ? docs
            : meetings;
      return new Response(JSON.stringify(body));
    }),
  );
});
afterEach(() => {
  transcripts = {};
  vi.unstubAllGlobals();
});

const show = (canEdit = true) =>
  render(
    <ReadOnlyProvider value={{ canEdit, level: canEdit ? 'EDIT' : 'VIEW', loading: false }}>
      <MeetingDocumentsPage />
    </ReadOnlyProvider>,
  );
const posts = () => sent.filter((s) => s.call === 'POST projects/p1/meeting-documents').map((s) => s.body);

describe('ミーティングドキュメント', () => {
  it('PDFやPowerPointをまとめて選ぶと、会議と開催回に結び付けて1つずつ登録する', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: '資料を追加' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    expect(pickField('会議', dialog)).toHaveTextContent('定例会');
    fireEvent.click(openPicker('開催回', dialog).getByRole('option', { name: /第3回/ }));
    await userEvent.upload(within(dialog).getByLabelText('ファイルを選ぶ'), [
      new File(['a'], '定例資料_1210.pdf', { type: 'application/pdf' }),
      new File(['b'], '見積の例.xlsx'),
    ]);
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[0]).toEqual({ meetingId: 'm1', occurrenceId: 'o1', kind: 'FILE', attachmentId: 'att-定例資料_1210.pdf', title: '定例資料_1210' });
    expect(posts()[1]).toMatchObject({ kind: 'FILE', title: '見積の例' });
    expect(await screen.findByRole('button', { name: /^定例資料_1210/ })).toBeInTheDocument();
  });

  it('一部のファイルが失敗しても、残りは登録し、失敗したファイルの名前を伝える', async () => {
    upload.mockImplementation(async (_p: string, file: File) => {
      if (file.name === 'だめ.pdf') throw new Error('大きすぎます');
      return { id: 'ok' };
    });
    show();
    await userEvent.click(await screen.findByRole('button', { name: '資料を追加' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    await userEvent.upload(within(dialog).getByLabelText('ファイルを選ぶ'), [new File(['a'], 'だめ.pdf'), new File(['b'], 'よい.pdf')]);
    expect(await within(dialog).findByText(/だめ\.pdf.*大きすぎます/)).toBeInTheDocument();
    expect(posts()).toHaveLength(1);
  });

  it('GoogleのURLは、1行に1つ書くとまとめてつなぐ。招待するアカウントも同じ所に出す', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: '資料を追加' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'GoogleのURL' }));
    expect(await within(dialog).findByText('reader@example.iam.gserviceaccount.com')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/GoogleのURL/), {
      target: { value: 'https://docs.google.com/document/d/a/edit\n\nhttps://docs.google.com/presentation/d/b/edit' },
    });
    await userEvent.click(within(dialog).getByRole('button', { name: '2件をつなぐ' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1]).toMatchObject({ kind: 'GOOGLE_DOC', googleDocUrl: 'https://docs.google.com/presentation/d/b/edit' });
  });

  it('GoogleのURLではない行があると、つなぐ前に知らせる', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: '資料を追加' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'GoogleのURL' }));
    fireEvent.change(within(dialog).getByLabelText(/GoogleのURL/), { target: { value: 'https://example.com/a' } });
    expect(within(dialog).getByText(/GoogleのURLではない行があります/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /つなぐ/ })).toBeDisabled();
  });

  it('会議のフォルダにファイルを落とすと、その会議の資料になる', async () => {
    show();
    const folder = (await screen.findByRole('button', { name: /^現場ヒアリング/ })).closest('[data-meeting]')!;
    fireEvent.drop(folder, { dataTransfer: { files: [new File(['a'], '写真.png', { type: 'image/png' })], types: ['Files'] } });
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toMatchObject({ meetingId: 'm2', kind: 'FILE', title: '写真' });
  });

  it('PDFはその場で開き、開催日と大きさも分かる', async () => {
    docs = [doc({})];
    show();
    expect(await screen.findByTitle('定例資料の表示')).toHaveAttribute('src', 'http://localhost:5021/api/attachments/a1/file');
    expect(screen.getAllByText(/12\/10/).length).toBeGreaterThan(0);
    expect(screen.getByText(/2\.4 ?MB/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ダウンロード/ })).toHaveAttribute('href', 'http://localhost:5021/api/attachments/a1/file?download=1');
  });

  it('その場で表示できないファイルは、開き方を伝える', async () => {
    docs = [doc({ title: '見積の例', file: { attachmentId: 'a', filename: '見積の例.zip', mimeType: '', size: 100, url: '/api/attachments/a/file' } })];
    show();
    expect(await screen.findByText(/この形式は画面に表示できません/)).toBeInTheDocument();
    expect(screen.queryByTitle('見積の例の表示')).toBeNull();
  });

  it('編集できない人には、追加と削除を出さない', async () => {
    docs = [doc({})];
    show(false);
    await screen.findByTitle('定例資料の表示');
    expect(screen.queryByRole('button', { name: '資料を追加' })).toBeNull();
    expect(screen.queryByRole('button', { name: /削除/ })).toBeNull();
  });
});

describe('会議ごとの記録', () => {
  it('会議体の下に、開いた会議が新しい順に並ぶ。はじめは一番新しい会議の議事録が開いている', async () => {
    show();
    const folder = (await screen.findByRole('button', { name: /^定例会/ })).closest<HTMLElement>('[data-meeting]')!;
    const held = within(folder).getAllByRole('button', { name: /回 定例会/ }).map((b) => b.textContent);
    expect(held[0]).toMatch(/12\/10.*第3回/);
    expect(held[1]).toMatch(/12\/3.*第2回/);
    const record = screen.getByRole('region', { name: /第3回 定例会/ });
    expect(record).toHaveTextContent('在庫の見方を決めた');
    expect(record).toHaveTextContent('来月から始める');
    expect(record).toHaveTextContent('山田');
    expect(within(record).getByRole('link', { name: /実会議/ })).toHaveAttribute('href', '/dashboard/projects/p1/meeting-occurrences?id=o1');
  });

  it('会議を押すと、その回の議事録に変わる。その回の資料は、会議の下に並ぶ', async () => {
    docs = [doc({ occurrenceId: 'o2', meetingId: 'm2', title: '見学の写真' })];
    show();
    await userEvent.click(await screen.findByRole('button', { name: /第2回 定例会/ }));
    expect(screen.getByRole('region', { name: /第2回 定例会/ })).toHaveTextContent('前回の話');
    const visit = screen.getByRole('button', { name: /工場見学/ }).closest<HTMLElement>('[data-occurrence]')!;
    expect(within(visit).getByRole('button', { name: /^見学の写真/ })).toBeInTheDocument();
  });

  it('サイドメニューから来たときは、その会議を開く', async () => {
    nav.query = 'occ=o2';
    show();
    expect(await screen.findByRole('region', { name: /工場見学/ })).toHaveTextContent('まだ議事録がありません');
  });

  it('全文のある会議は、「全文」を押すと話したことを全部読める', async () => {
    transcripts.o1 = '[00:01] 在庫をどう見るかの話';
    show();
    const pane = await screen.findByRole('region', { name: /第3回 定例会/ });
    expect(pane).toHaveTextContent('在庫の見方を決めた');
    await userEvent.click(within(pane).getByRole('tab', { name: '全文' }));
    expect(await within(pane).findByText('在庫をどう見るかの話')).toBeInTheDocument();
    expect(pane).not.toHaveTextContent('在庫の見方を決めた');
  });

  it('会議の画面からGoogleドキュメントを作ると、議事録入りで作られ、その回の資料になる', async () => {
    show();
    await userEvent.click(within(await screen.findByRole('region', { name: /第3回/ })).getByRole('button', { name: 'Googleドキュメントを作る' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    expect(within(dialog).getByLabelText('ドキュメントの名前')).toHaveValue('2026/12/10 第3回 定例会');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Googleで作る' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(google.scope).toBe('https://www.googleapis.com/auth/drive.file');
    expect(googleCalls).toHaveLength(1);
    expect(googleCalls[0].body).toContain('在庫の見方を決めた');
    expect(posts()[0]).toEqual({ meetingId: 'm1', occurrenceId: 'o1', kind: 'GOOGLE_DOC', title: '2026/12/10 第3回 定例会', googleDocUrl: 'https://docs.google.com/document/d/g1/edit' });
  });

  it('議事録を入れずに作ることも、会社の人が編集できるようにすることもできる', async () => {
    show();
    await userEvent.click(within(await screen.findByRole('region', { name: /第3回/ })).getByRole('button', { name: 'Googleドキュメントを作る' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /議事録を入れておく/ }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /同じ会社の人/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Googleで作る' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(googleCalls[0].body).not.toContain('在庫の見方を決めた');
    expect(googleCalls.map((c) => c.url).some((u) => u.includes('/files/g1/permissions'))).toBe(true);
  });

  it('Googleの画面を閉じたら何も作らず、そのことを伝える', async () => {
    google.denied = true;
    show();
    await userEvent.click(within(await screen.findByRole('region', { name: /第3回/ })).getByRole('button', { name: 'Googleドキュメントを作る' }));
    const dialog = await screen.findByRole('dialog', { name: '資料を追加' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Googleで作る' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/閉じ/);
    expect(googleCalls).toHaveLength(0);
    expect(posts()).toHaveLength(0);
  });

  it('編集できない人は、議事録は読めるが、作るボタンは出ない', async () => {
    show(false);
    expect(await screen.findByRole('region', { name: /第3回/ })).toHaveTextContent('在庫の見方を決めた');
    expect(screen.queryByRole('button', { name: /作る/ })).toBeNull();
  });

  it('会議の行にファイルを落とすと、その回の資料になる', async () => {
    show();
    const row = (await screen.findByRole('button', { name: /第2回 定例会/ })).closest('[data-occurrence]')!;
    fireEvent.drop(row, { dataTransfer: { files: [new File(['a'], '配布.pdf')], types: ['Files'] } });
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]).toMatchObject({ meetingId: 'm1', occurrenceId: 'o0', title: '配布' });
  });

  it('URLで会議を開いたあとに資料を足すと、足した資料が開く', async () => {
    nav.query = 'occ=o2';
    show();
    const record = await screen.findByRole('region', { name: /工場見学/ });
    await userEvent.upload(within(record).getByLabelText('この回の資料を選ぶ'), new File(['a'], '見学の写真.pdf', { type: 'application/pdf' }));
    expect(await screen.findByTitle('見学の写真の表示')).toBeInTheDocument();
    expect(posts()[0]).toMatchObject({ meetingId: 'm2', occurrenceId: 'o2' });
  });
});
