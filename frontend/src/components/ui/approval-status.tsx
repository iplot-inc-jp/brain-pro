'use client';

/**
 * 承認状態バッジ＋承認ボタン。
 *
 * UI上は「承認済み／未承認」の2値バッジで表示する（NEEDS_REAPPROVAL は「未承認」側に含める）。
 * 承認後に編集された場合は、バッジの下に「いつ承認され、いつ更新されたか」を補足表示する。
 * 承認操作は人間が行うことを想定しており、AIエージェント向けのMCPツールとしては公開していない。
 */

import { Loader2, CheckCircle2, ShieldQuestion } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { ApprovalStatus } from '@/lib/masters';

function formatDate(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

export function ApprovalStatusView({
  status,
  approvedAt,
  approvedByEmail,
  updatedAt,
  onApprove,
  busy,
  canEdit,
}: {
  status: ApprovalStatus;
  approvedAt: string | null;
  approvedByEmail: string | null;
  updatedAt: string;
  onApprove: () => void;
  busy: boolean;
  canEdit: boolean;
}) {
  const approved = status === 'APPROVED';

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
        {approved ? (
          <Badge variant="secondary" className="border-emerald-200 bg-emerald-50 text-emerald-700">
            <CheckCircle2 className="mr-1 h-3 w-3" />
            承認済み
          </Badge>
        ) : (
          <Badge variant="muted">
            <ShieldQuestion className="mr-1 h-3 w-3" />
            未承認
          </Badge>
        )}
        {canEdit && (
          <button
            type="button"
            onClick={onApprove}
            disabled={busy || approved}
            className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10 disabled:cursor-default disabled:text-gray-300 disabled:hover:bg-transparent"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : approved ? '承認済み' : '承認'}
          </button>
        )}
      </div>
      {status === 'NEEDS_REAPPROVAL' && (
        <span className="text-[11px] text-gray-400">
          {formatDate(approvedAt)}承認 → {formatDate(updatedAt)}更新
        </span>
      )}
      {status === 'APPROVED' && approvedByEmail && (
        <span className="truncate text-[11px] text-gray-400" title={approvedByEmail}>
          {formatDate(approvedAt)}・{approvedByEmail}
        </span>
      )}
    </div>
  );
}
