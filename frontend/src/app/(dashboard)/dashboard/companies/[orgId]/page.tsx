'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Building2,
  Key,
  Users,
  Loader2,
  Check,
  Eye,
  EyeOff,
  ShieldAlert,
  UserPlus,
  Trash2,
  KeyRound,
  Inbox,
  SlidersHorizontal,
} from 'lucide-react';
import { PageHeader } from '@/components/ui/page-header';
import { HelpTooltip } from '@/components/ui/help-tooltip';
import { HowToPanel } from '@/components/ui/how-to-panel';
import { InviteLinksPanel } from '@/components/company/InviteLinksPanel';
import { IproBotPanel } from '@/components/company/IproBotPanel';
import { responseMessage } from '@/lib/response-message';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5021';

type OrgStatus = 'active' | 'suspended';
type MemberRole = 'OWNER' | 'ADMIN' | 'MEMBER' | 'VIEWER';

type Organization = {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  status?: OrgStatus;
  anthropicApiKeyConfigured?: boolean;
};

type Member = {
  userId: string;
  email: string;
  name?: string | null;
  role: MemberRole;
  /** 本人がログインできる状態か（パスワード設定済み・Google連携済み）。false は招待中。 */
  claimed: boolean;
  /** 自分がこの人の氏名・パスワードを変更できるか。 */
  accountEditable: boolean;
};

// サーバーの登録時と同じ下限
const MIN_PASSWORD_LENGTH = 8;

type MemberApiToken = {
  id: string;
  name: string;
  lastUsedAt: string | null;
  createdAt: string;
  issuedByUserId: string | null;
  issuedByName: string | null;
};

// 会社管理者 = OWNER/ADMIN, 会社メンバー = MEMBER/VIEWER
function isCompanyAdminRole(role: MemberRole): boolean {
  return role === 'OWNER' || role === 'ADMIN';
}

function roleLabel(role: MemberRole): string {
  return isCompanyAdminRole(role) ? '会社管理者' : '会社メンバー';
}

export default function CompanySettingsPage() {
  const params = useParams();
  const router = useRouter();
  const orgId = params?.orgId as string;

  const [org, setOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [howToOpen, setHowToOpen] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 権限
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [myUserId, setMyUserId] = useState<string | null>(null);
  const [authorized, setAuthorized] = useState<boolean | null>(null);

  // ステータス
  const [status, setStatus] = useState<OrgStatus>('active');
  const [statusSaving, setStatusSaving] = useState(false);

  // APIキー
  const [anthropicApiKey, setAnthropicApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [keySaving, setKeySaving] = useState(false);

  // メンバー追加
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberPassword, setNewMemberPassword] = useState('');
  const [newMemberRole, setNewMemberRole] = useState<'admin' | 'general'>('general');
  const [addingMember, setAddingMember] = useState(false);

  // メンバー別 会社スコープトークン（展開している memberUserId をキーに保持）。
  const [tokenPanelFor, setTokenPanelFor] = useState<string | null>(null);
  const [memberTokens, setMemberTokens] = useState<MemberApiToken[]>([]);
  const [newMemberTokenName, setNewMemberTokenName] = useState('');
  const [memberTokenBusy, setMemberTokenBusy] = useState(false);
  const [issuedMemberToken, setIssuedMemberToken] = useState<string | null>(null);

  const getHeaders = useCallback(() => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return headers;
  }, []);

  const fetchMembers = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/members`, {
        headers: getHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        const list: Member[] = Array.isArray(data) ? data : [];
        setMembers(list);
        return list;
      }
    } catch (err) {
      console.error('Failed to fetch members:', err);
    }
    return [] as Member[];
  }, [orgId, getHeaders]);

  useEffect(() => {
    if (!orgId) return;
    (async () => {
      setLoading(true);

      // 現在のユーザー
      let superAdmin = false;
      let userId: string | null = null;
      try {
        const meRes = await fetch(`${API_URL}/api/auth/me`, { headers: getHeaders() });
        if (meRes.ok) {
          const me = await meRes.json();
          superAdmin = Boolean(me?.isSuperAdmin);
          userId = me?.id ?? null;
        }
      } catch (err) {
        console.error('Failed to fetch current user:', err);
      }
      setIsSuperAdmin(superAdmin);
      setMyUserId(userId);

      // 会社情報・設定
      try {
        const res = await fetch(`${API_URL}/api/organizations/${orgId}/settings`, {
          headers: getHeaders(),
        });
        if (res.ok) {
          const settings: Organization = await res.json();
          setOrg(settings);
          setStatus(settings.status || 'active');
          setHasApiKey(Boolean(settings.anthropicApiKeyConfigured));
        }
      } catch (err) {
        console.error('Failed to fetch organization:', err);
      }

      // メンバー
      const memberList = await fetchMembers();

      // 認可: すべての管理者 もしくは その会社の会社管理者(OWNER/ADMIN)
      const myMembership = memberList.find((m) => m.userId === userId);
      const companyAdmin = myMembership ? isCompanyAdminRole(myMembership.role) : false;
      setAuthorized(superAdmin || companyAdmin);

      setLoading(false);
    })();
  }, [orgId, getHeaders, fetchMembers]);

  const handleSaveStatus = async (next: OrgStatus) => {
    setStatusSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/settings`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ status: next }),
      });
      if (res.ok) {
        setStatus(next);
        setMessage({ type: 'success', text: 'ステータスを更新しました' });
      } else {
        setMessage({
          type: 'error',
          text: await responseMessage(res, 'ステータスの更新に失敗しました'),
        });
      }
    } catch (err) {
      console.error('Failed to update status:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    } finally {
      setStatusSaving(false);
    }
  };

  const handleSaveApiKey = async () => {
    if (!anthropicApiKey) return;
    setKeySaving(true);
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/settings`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ anthropicApiKey }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        setHasApiKey(data?.anthropicApiKeyConfigured ?? true);
        setAnthropicApiKey('');
        setMessage({ type: 'success', text: 'APIキーを保存しました' });
      } else {
        setMessage({
          type: 'error',
          text: await responseMessage(res, 'APIキーの保存に失敗しました'),
        });
      }
    } catch (err) {
      console.error('Failed to save api key:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    } finally {
      setKeySaving(false);
    }
  };

  const handleClearApiKey = async () => {
    if (!confirm('この会社のAPIキーを削除してもよろしいですか？')) return;
    setKeySaving(true);
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/settings`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ anthropicApiKey: '' }),
      });
      if (res.ok) {
        setHasApiKey(false);
        setMessage({ type: 'success', text: 'APIキーを削除しました' });
      } else {
        setMessage({ type: 'error', text: 'APIキーの削除に失敗しました' });
      }
    } catch (err) {
      console.error('Failed to clear api key:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    } finally {
      setKeySaving(false);
    }
  };

  const handleAddMember = async () => {
    if (!newMemberEmail) return;
    setAddingMember(true);
    setMessage(null);
    // 会社管理者 → OWNER, 会社メンバー → MEMBER
    const role: MemberRole = newMemberRole === 'admin' ? 'OWNER' : 'MEMBER';
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/members`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          email: newMemberEmail,
          role,
          name: newMemberName || undefined,
          password: newMemberPassword || undefined,
        }),
      });
      if (res.ok) {
        await fetchMembers();
        setNewMemberEmail('');
        setNewMemberName('');
        setNewMemberPassword('');
        setNewMemberRole('general');
        const body = await res.json().catch(() => null);
        setMessage({
          type: 'success',
          text: body?.invited
            ? 'メンバーを招待しました（本人が登録するか、パスワードを設定するとログインできます）'
            : body?.message || 'メンバーを追加しました',
        });
      } else {
        setMessage({
          type: 'error',
          text: await responseMessage(res, 'メンバーの追加に失敗しました'),
        });
      }
    } catch (err) {
      console.error('Failed to add member:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    } finally {
      setAddingMember(false);
    }
  };

  const handleChangeRole = async (member: Member, nextKind: 'admin' | 'general') => {
    const role: MemberRole = nextKind === 'admin' ? 'OWNER' : 'MEMBER';
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/members/${member.userId}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ role }),
      });
      if (res.ok) {
        setMembers((prev) =>
          prev.map((m) => (m.userId === member.userId ? { ...m, role } : m)),
        );
        setMessage({ type: 'success', text: '権限を変更しました' });
      } else {
        setMessage({
          type: 'error',
          text: await responseMessage(res, '権限の変更に失敗しました'),
        });
      }
    } catch (err) {
      console.error('Failed to change role:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    }
  };

  const handleResetPassword = async (member: Member) => {
    const pw = window.prompt(
      `${member.email} の新しいパスワードを入力（${MIN_PASSWORD_LENGTH}文字以上）`,
    );
    if (!pw) return;
    if (pw.length < MIN_PASSWORD_LENGTH) {
      setMessage({
        type: 'error',
        text: `パスワードは${MIN_PASSWORD_LENGTH}文字以上にしてください`,
      });
      return;
    }
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/members/${member.userId}`, {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ password: pw }),
      });
      if (res.ok) {
        await fetchMembers();
        setMessage({ type: 'success', text: 'パスワードを設定しました' });
      } else {
        setMessage({
          type: 'error',
          text: await responseMessage(res, 'パスワードの設定に失敗しました'),
        });
      }
    } catch (err) {
      console.error('Failed to reset password:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    }
  };

  const handleRemoveMember = async (member: Member) => {
    if (!confirm(`${member.email} を会社から削除しますか？`)) return;
    setMessage(null);
    try {
      const res = await fetch(`${API_URL}/api/organizations/${orgId}/members/${member.userId}`, {
        method: 'DELETE',
        headers: getHeaders(),
      });
      if (res.ok) {
        setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
        setMessage({ type: 'success', text: 'メンバーを削除しました' });
      } else {
        setMessage({
          type: 'error',
          text: await responseMessage(res, 'メンバーの削除に失敗しました'),
        });
      }
    } catch (err) {
      console.error('Failed to remove member:', err);
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    }
  };

  const openTokenPanel = useCallback(
    async (member: Member) => {
      setTokenPanelFor(member.userId);
      setIssuedMemberToken(null);
      setNewMemberTokenName('');
      setMemberTokens([]);
      try {
        const res = await fetch(
          `${API_URL}/api/organizations/${orgId}/members/${member.userId}/api-tokens`,
          { headers: getHeaders() },
        );
        if (res.ok) setMemberTokens(await res.json());
      } catch (err) {
        console.error('Failed to fetch member tokens:', err);
      }
    },
    [orgId, getHeaders],
  );

  const issueMemberToken = async (member: Member) => {
    const name = newMemberTokenName.trim();
    if (!name) return;
    setMemberTokenBusy(true);
    setMessage(null);
    setIssuedMemberToken(null);
    try {
      const res = await fetch(
        `${API_URL}/api/organizations/${orgId}/members/${member.userId}/api-tokens`,
        { method: 'POST', headers: getHeaders(), body: JSON.stringify({ name }) },
      );
      if (res.ok) {
        const data = await res.json();
        setIssuedMemberToken(data.token);
        setNewMemberTokenName('');
        await openTokenPanel(member);
        setIssuedMemberToken(data.token); // openTokenPanel が null 化するので再セット
        setMessage({
          type: 'success',
          text: `${member.name || member.email} 用のトークンを発行しました。今すぐコピーしてください（再表示できません）。`,
        });
      } else {
        const err = await res.json().catch(() => null);
        setMessage({ type: 'error', text: err?.message || 'トークンの発行に失敗しました' });
      }
    } catch {
      setMessage({ type: 'error', text: 'エラーが発生しました' });
    } finally {
      setMemberTokenBusy(false);
    }
  };

  const revokeMemberToken = async (member: Member, tokenId: string) => {
    if (!window.confirm('このトークンを失効しますか？このトークンを使う連携は無効になります。')) return;
    try {
      const res = await fetch(
        `${API_URL}/api/organizations/${orgId}/members/${member.userId}/api-tokens/${tokenId}`,
        { method: 'DELETE', headers: getHeaders() },
      );
      if (res.ok) {
        await openTokenPanel(member);
        setMessage({ type: 'success', text: 'トークンを失効しました' });
      } else {
        setMessage({ type: 'error', text: '失効に失敗しました' });
      }
    } catch {
      setMessage({ type: 'error', text: '失効に失敗しました' });
    }
  };

  if (loading) {
    return (
      <div
        className="flex items-center justify-center h-[400px]"
        style={{ fontFamily: '"Yu Gothic", "游ゴシック", sans-serif' }}
      >
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (authorized === false) {
    return (
      <div
        className="flex flex-col items-center justify-center h-[400px] text-center"
        style={{ fontFamily: '"Yu Gothic", "游ゴシック", sans-serif' }}
      >
        <div className="w-16 h-16 rounded-full bg-amber-50 flex items-center justify-center mb-4 border border-amber-200">
          <ShieldAlert className="h-8 w-8 text-amber-500" />
        </div>
        <h1 className="text-xl font-bold text-gray-900">この会社を管理する権限がありません</h1>
        <p className="text-gray-500 mt-2">会社管理者またはすべての管理者のみ利用できます。</p>
      </div>
    );
  }

  return (
    <div className="space-y-6" style={{ fontFamily: '"Yu Gothic", "游ゴシック", sans-serif' }}>
      <PageHeader
        title={org?.name || '会社設定'}
        description={org?.slug}
        help="この会社のAnthropic APIキー・稼働ステータス・メンバーを管理します。APIキーは会社単位で利用され、設定の有無のみ表示されます。"
        backHref="/dashboard/companies"
        backLabel="会社一覧へ"
        actions={
          <>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/dashboard/companies/${orgId}/ai-settings`}>
              <SlidersHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />
              AIモデルとプロンプト
            </Link>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href={`/dashboard/companies/${orgId}/crm-inbox`}>
              <Inbox className="mr-1.5 h-4 w-4" aria-hidden="true" />
              CRM受信箱
            </Link>
          </Button>
          <HowToPanel
          open={howToOpen}
          onOpenChange={setHowToOpen}
          steps={[
            '「AI設定」タブで、この会社専用のAnthropic APIキーを設定できます（設定の有無のみ表示されます）。',
            '「AIモデルとプロンプト」で、AI を使う機能ごとの会社の標準（モデルと指示）を決められます。',
            '「ステータス」タブで、会社の稼働 / 停止の記録を確認できます（切り替えはすべての管理者のみ。停止中でも利用は制限されません）。',
            '「メンバー」タブで、メールアドレスと権限（会社管理者 / 会社メンバー）を指定してメンバーを追加します。',
            '既存メンバーは権限の変更や削除ができます。会社管理者(OWNER)は最低1人必要です。本登録済みの人の氏名・パスワードは、本人だけが変更できます。',
          ]}
          shortcuts={[{ keys: '?', desc: 'この操作方法を開く' }]}
        />
          </>
        }
      />

      {message && (
        <div
          className={
            message.type === 'success'
              ? 'p-4 rounded-lg bg-green-50 border border-green-200 text-green-800'
              : 'p-4 rounded-lg bg-red-50 border border-red-200 text-red-800'
          }
        >
          {message.text}
        </div>
      )}

      <Tabs defaultValue="ai" className="space-y-6">
        <TabsList className="bg-gray-100 border border-gray-200 max-w-full overflow-x-auto">
          <TabsTrigger value="ai" className="data-[state=active]:bg-white data-[state=active]:text-gray-900">
            <Key className="h-4 w-4 mr-2" />
            AI設定
          </TabsTrigger>
          <TabsTrigger value="status" className="data-[state=active]:bg-white data-[state=active]:text-gray-900">
            <Building2 className="h-4 w-4 mr-2" />
            ステータス
          </TabsTrigger>
          <TabsTrigger value="members" className="data-[state=active]:bg-white data-[state=active]:text-gray-900">
            <Users className="h-4 w-4 mr-2" />
            メンバー
          </TabsTrigger>
        </TabsList>

        {/* AI設定 */}
        <TabsContent value="ai">
          <Card className="bg-white border-gray-200">
            <CardHeader>
              <CardTitle className="text-gray-900 flex items-center gap-2">
                Anthropic (Claude) APIキー
                <HelpTooltip text="この会社専用のAPIキーです。設定されている場合、この会社のプロジェクトでのAI処理にこのキーが優先的に使われます。未設定の場合はユーザー設定または全体設定が使われます。" />
              </CardTitle>
              <CardDescription className="text-gray-500">
                会社単位のAI APIキーを設定します（保存後はキー文字列は表示されません）
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-gray-600">現在の状態</span>
                {hasApiKey ? (
                  <span className="inline-flex items-center gap-1.5 text-green-600 text-sm">
                    <Check className="h-4 w-4" />
                    設定済み
                  </span>
                ) : (
                  <span className="text-sm text-gray-400">未設定</span>
                )}
              </div>

              <div className="p-4 bg-gray-50 rounded-lg border border-gray-200 space-y-4">
                <div className="relative">
                  <Input
                    type={showKey ? 'text' : 'password'}
                    placeholder={hasApiKey ? '新しいキーで上書き...' : 'sk-ant-api03-...'}
                    value={anthropicApiKey}
                    onChange={(e) => setAnthropicApiKey(e.target.value)}
                    className="bg-white border-gray-300 text-gray-900 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <div className="flex gap-2">
                  <Button
                    onClick={handleSaveApiKey}
                    disabled={!anthropicApiKey || keySaving}
                    className="bg-blue-600 hover:bg-blue-700"
                  >
                    {keySaving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                    保存
                  </Button>
                  {hasApiKey && (
                    <Button
                      variant="outline"
                      onClick={handleClearApiKey}
                      disabled={keySaving}
                      className="border-red-300 text-red-600 hover:bg-red-50"
                    >
                      削除
                    </Button>
                  )}
                </div>
              </div>

              <p className="text-sm text-gray-500">
                APIキーは
                <a
                  href="https://console.anthropic.com/settings/keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:underline ml-1"
                >
                  Anthropicコンソール
                </a>
                で取得できます。
              </p>
            </CardContent>
          </Card>

          <IproBotPanel orgId={orgId} />
        </TabsContent>

        {/* ステータス */}
        <TabsContent value="status">
          <Card className="bg-white border-gray-200">
            <CardHeader>
              <CardTitle className="text-gray-900">会社ステータス</CardTitle>
              <CardDescription className="text-gray-500">
                会社の稼働状態の記録です。停止中にしても、メンバーの利用は制限されません。
                {!isSuperAdmin && ' 切り替えられるのは、すべての管理者だけです。'}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-gray-600">現在のステータス</span>
                <span
                  className={
                    status === 'suspended'
                      ? 'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-red-50 text-red-700 border border-red-200'
                      : 'inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium bg-green-50 text-green-700 border border-green-200'
                  }
                >
                  {status === 'suspended' ? '停止中' : '稼働中'}
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  onClick={() => handleSaveStatus('active')}
                  disabled={!isSuperAdmin || statusSaving || status === 'active'}
                  className="bg-green-600 hover:bg-green-700"
                >
                  {statusSaving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  稼働させる
                </Button>
                <Button
                  variant="outline"
                  onClick={() => handleSaveStatus('suspended')}
                  disabled={!isSuperAdmin || statusSaving || status === 'suspended'}
                  className="border-red-300 text-red-600 hover:bg-red-50"
                >
                  停止する
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* メンバー */}
        <TabsContent value="members" className="space-y-6">
          {/* 外部連携用の個人クレデンシャル（sk_ APIキー / ユーザー追従JWT）への導線。
              これらは会社スコープではなく各メンバー個人が「アカウント」設定で発行する（発行者の権限に追従）。 */}
          <div className="flex items-start gap-3 p-4 rounded-lg bg-blue-50 border border-blue-200">
            <KeyRound className="h-5 w-5 text-blue-600 mt-0.5 shrink-0" />
            <div className="space-y-1 text-sm">
              <p className="font-medium text-blue-900">
                外部連携用のAPIキー・トークンは「アカウント」設定で発行します
              </p>
              <p className="text-blue-700">
                ipro などの外部連携で使う <b>APIキー（sk_…）</b> と <b>ユーザー追従トークン（JWT）</b> は、
                会社スコープではなく<b>各メンバー個人</b>が発行します（発行したメンバーの現在の権限に追従します）。
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-1 border-blue-300 text-blue-700 hover:bg-blue-100"
                onClick={() => router.push('/dashboard/settings')}
              >
                <KeyRound className="h-4 w-4 mr-2" />
                アカウント設定を開く
              </Button>
            </div>
          </div>

          <Card className="bg-white border-gray-200">
            <CardHeader>
              <CardTitle className="text-gray-900 flex items-center gap-2">
                メンバー管理
                <HelpTooltip text="会社管理者(OWNER/ADMIN)は会社全体の管理ができます。会社メンバー(MEMBER/VIEWER)はプロジェクトの作業を行います。" />
              </CardTitle>
              <CardDescription className="text-gray-500">
                メールアドレスでメンバーを追加し、権限を管理します
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <InviteLinksPanel orgId={orgId} />
              {/* 追加フォーム */}
              <div className="p-4 bg-gray-50 rounded-lg border border-gray-200 space-y-3">
                <div className="grid gap-3 sm:grid-cols-[1fr_200px_auto] sm:items-end">
                  <div className="space-y-1.5">
                    <Label className="text-gray-700 text-sm">メールアドレス</Label>
                    <Input
                      type="email"
                      value={newMemberEmail}
                      onChange={(e) => setNewMemberEmail(e.target.value)}
                      placeholder="user@example.com"
                      className="bg-white border-gray-300 text-gray-900"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-gray-700 text-sm flex items-center gap-1.5">
                      権限
                      <HelpTooltip text="会社管理者はメンバー管理や会社設定が可能です。会社メンバーはプロジェクト作業を行います。" />
                    </Label>
                    <Select
                      value={newMemberRole}
                      onValueChange={(v) => setNewMemberRole(v as 'admin' | 'general')}
                    >
                      <SelectTrigger className="bg-white border-gray-300 text-gray-900">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="bg-white border-gray-200">
                        <SelectItem value="general" className="text-gray-700">
                          会社メンバー
                        </SelectItem>
                        <SelectItem value="admin" className="text-gray-700">
                          会社管理者
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    onClick={handleAddMember}
                    disabled={!newMemberEmail || addingMember}
                  >
                    {addingMember ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    ) : (
                      <UserPlus className="h-4 w-4 mr-2" />
                    )}
                    追加
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label className="text-gray-700 text-sm">氏名（任意）</Label>
                    <Input
                      value={newMemberName}
                      onChange={(e) => setNewMemberName(e.target.value)}
                      placeholder="山田 太郎"
                      className="bg-white border-gray-300 text-gray-900"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-gray-700 text-sm flex items-center gap-1.5">
                      初期パスワード（任意）
                      <HelpTooltip text="管理者が初期パスワード（8文字以上）を設定すると、本人はメール＋このパスワードで即ログインできます。空なら招待（本人が登録時に設定）。すでに登録済みの人には使われず、会社への追加だけを行います。" />
                    </Label>
                    <Input
                      type="password"
                      value={newMemberPassword}
                      onChange={(e) => setNewMemberPassword(e.target.value)}
                      placeholder="未入力なら招待"
                      minLength={MIN_PASSWORD_LENGTH}
                      className="bg-white border-gray-300 text-gray-900"
                    />
                  </div>
                </div>
              </div>

              {/* メンバー一覧 */}
              {members.length > 0 ? (
                <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg">
                  {members.map((m) => {
                    const kind: 'admin' | 'general' = isCompanyAdminRole(m.role)
                      ? 'admin'
                      : 'general';
                    const isMe = m.userId === myUserId;
                    return (
                      <div key={m.userId}>
                        <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-gray-900 truncate">
                              {m.name || m.email}
                              {isMe && <span className="ml-2 text-xs text-blue-600">(自分)</span>}
                              {!m.claimed && (
                                <span
                                  className="ml-2 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-normal text-amber-700"
                                  title="本人がまだ登録していません。本人が登録するか、初期パスワードを設定するとログインできます"
                                >
                                  招待中
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-gray-500 truncate">{m.email}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                            <span className="hidden sm:inline text-xs text-gray-400">
                              {roleLabel(m.role)}
                            </span>
                            <Select
                              value={kind}
                              onValueChange={(v) => handleChangeRole(m, v as 'admin' | 'general')}
                            >
                              <SelectTrigger className="w-[150px] bg-white border-gray-300 text-gray-900 h-9">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="bg-white border-gray-200">
                                <SelectItem value="general" className="text-gray-700">
                                  会社メンバー
                                </SelectItem>
                                <SelectItem value="admin" className="text-gray-700">
                                  会社管理者
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                tokenPanelFor === m.userId
                                  ? setTokenPanelFor(null)
                                  : openTokenPanel(m)
                              }
                              title="このメンバー用のAPIトークン（会社スコープ）を発行/管理"
                            >
                              <KeyRound className="h-4 w-4 mr-1" />
                              トークン
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleResetPassword(m)}
                              disabled={!m.accountEditable}
                              aria-label="パスワードを設定"
                              title={
                                m.accountEditable
                                  ? 'パスワードを設定/再設定'
                                  : '登録済みの人のパスワードは、本人だけが変更できます（アカウント設定から）'
                              }
                            >
                              <KeyRound className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleRemoveMember(m)}
                              aria-label="会社から削除"
                              className="border-red-300 text-red-600 hover:bg-red-50"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                        {tokenPanelFor === m.userId && (
                          <div className="px-4 pb-4 space-y-3 bg-gray-50 border-t border-gray-100">
                            <p className="text-xs text-gray-500 pt-3">
                              このメンバーの権限で動く、この会社だけに効くAPIトークン（JWT）です。ipro など外部連携に貼り付けて使います。
                            </p>
                            <div className="flex gap-2">
                              <Input
                                value={newMemberTokenName}
                                onChange={(e) => setNewMemberTokenName(e.target.value)}
                                placeholder="用途（例: ipro連携）"
                                className="bg-white border-gray-300 text-gray-900 h-9"
                              />
                              <Button
                                size="sm"
                                onClick={() => issueMemberToken(m)}
                                disabled={!newMemberTokenName.trim() || memberTokenBusy}
                              >
                                {memberTokenBusy ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  '発行'
                                )}
                              </Button>
                            </div>
                            {issuedMemberToken && (
                              <div className="p-2 rounded bg-amber-50 border border-amber-200 space-y-1">
                                <p className="text-xs text-amber-800">
                                  このトークンは一度だけ表示されます。今すぐコピーしてください。
                                </p>
                                <div className="flex gap-2 items-center">
                                  <code className="flex-1 text-xs break-all bg-white p-1.5 rounded border border-amber-200">
                                    {issuedMemberToken}
                                  </code>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => {
                                      navigator.clipboard.writeText(issuedMemberToken);
                                      setMessage({ type: 'success', text: 'トークンをコピーしました' });
                                    }}
                                  >
                                    コピー
                                  </Button>
                                </div>
                              </div>
                            )}
                            {memberTokens.length > 0 ? (
                              <div className="space-y-1">
                                {memberTokens.map((t) => (
                                  <div
                                    key={t.id}
                                    className="flex items-center justify-between text-xs bg-white border border-gray-200 rounded px-2 py-1.5"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-medium text-gray-800">{t.name}</span>
                                      <span className="text-gray-400 ml-2">
                                        発行: {t.issuedByName ?? '—'} ・{' '}
                                        {new Date(t.createdAt).toLocaleDateString('ja-JP')}
                                      </span>
                                    </div>
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      className="border-red-300 text-red-600 hover:bg-red-50 h-7"
                                      onClick={() => revokeMemberToken(m, t.id)}
                                    >
                                      失効
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-gray-400">発行済みトークンはありません</p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-gray-400 text-center py-6">メンバーがいません</p>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
