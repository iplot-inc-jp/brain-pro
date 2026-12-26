import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleConnection } from './GoogleConnection';

const EMAIL = 'reader@example.iam.gserviceaccount.com';
type Account = { email: string; source: 'ORGANIZATION' | 'SYSTEM'; updatedAt: string | null } | null;
let account: Account;
let canManage: boolean;
let check: object;
let calls: { call: string; body?: Record<string, unknown> }[];

beforeEach(() => {
  account = null;
  canManage = true;
  check = { ok: true, name: '定例資料', mimeType: '', kind: 'presentation', via: 'SERVICE_ACCOUNT' };
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^.*\/api\//, '');
      calls.push({ call: `${init?.method ?? 'GET'} ${path}`, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path === 'projects/p1') return new Response(JSON.stringify({ id: 'p1', organizationId: 'org1' }));
      if (path.endsWith('/google-check')) return new Response(JSON.stringify(check));
      if (path.endsWith('/google-service-account')) {
        if (init?.method === 'PUT') account = { email: EMAIL, source: 'ORGANIZATION', updatedAt: '2026-12-27T00:00:00Z' };
        if (init?.method === 'DELETE') {
          account = null;
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ account, canManage }));
      }
      return new Response(JSON.stringify({ message: '未設定' }), { status: 503 });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('Googleの連携', () => {
  it('招待するアカウントが無いときは、作り方と鍵ファイルの登録を出し、登録するとアドレスが出る', async () => {
    render(<GoogleConnection projectId="p1" />);
    expect(await screen.findByText(/招待用アカウントは、まだ登録されていません/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '招待用アカウントを登録' }));
    expect(screen.getByText(/Google Drive API/)).toBeInTheDocument();
    const key = '{"type":"service_account","client_email":"x"}';
    await userEvent.upload(screen.getByLabelText('鍵ファイル（JSON）'), new File([key], 'key.json', { type: 'application/json' }));
    expect(await screen.findByText(EMAIL)).toBeInTheDocument();
    expect(calls.find((c) => c.call.startsWith('PUT'))).toEqual({
      call: 'PUT organizations/org1/google-service-account',
      body: { keyJson: key },
    });
    expect(screen.getByRole('button', { name: /コピー/ })).toBeInTheDocument();
  });

  it('会社の管理者でない人には、登録を出さず、誰に頼めばよいかを出す', async () => {
    canManage = false;
    render(<GoogleConnection projectId="p1" />);
    expect(await screen.findByText(/会社の管理者/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '招待用アカウントを登録' })).toBeNull();
  });

  it('URLを入れて確かめると、読めるかどうかと、読めないときの直し方が分かる', async () => {
    account = { email: EMAIL, source: 'ORGANIZATION', updatedAt: null };
    render(<GoogleConnection projectId="p1" />);
    fireEvent.change(await screen.findByLabelText('GoogleのファイルかフォルダのURL'), { target: { value: 'https://docs.google.com/presentation/d/a/edit' } });
    await userEvent.click(screen.getByRole('button', { name: '読めるか確かめる' }));
    expect(await screen.findByText(/「定例資料」を読めます/)).toBeInTheDocument();

    check = { ok: false, reason: 'NOT_SHARED', message: `${EMAIL} を閲覧者として招待してください` };
    await userEvent.click(screen.getByRole('button', { name: '読めるか確かめる' }));
    expect(await screen.findByText(new RegExp('閲覧者として招待してください'))).toBeInTheDocument();
  });

  it('外すときは確かめる。共通のアカウントを使っているときは外せない', async () => {
    account = { email: EMAIL, source: 'ORGANIZATION', updatedAt: null };
    render(<GoogleConnection projectId="p1" />);
    await userEvent.click(await screen.findByRole('button', { name: '登録を外す' }));
    expect(calls.some((c) => c.call.startsWith('DELETE'))).toBe(false);
    await userEvent.click(await screen.findByRole('button', { name: '外す' }));
    await waitFor(() => expect(calls.some((c) => c.call === 'DELETE organizations/org1/google-service-account')).toBe(true));
  });
});
