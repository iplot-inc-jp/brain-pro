'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Loader2, Mail } from 'lucide-react';
import { ErrorNote, Field, RecordModal, inputClass, primaryButton, subtleButton } from '@/components/records/record-modal';
import { useReadOnly } from '@/components/read-only-context';
import { PickField } from '@/components/ui/pick-field';
import type { Inquiry } from '@/lib/inquiries';
import { mailText, recipientsOf } from '@/lib/inquiry-share';

/** 相手ごとに、メールに貼る文を作ってコピーする。このアプリからは送らない。 */
export function InquiryMailDialog({
  rows,
  onMarkWaiting,
  onClose,
}: {
  /** 一覧でいま見えているもの */
  rows: Inquiry[];
  /** 未送付のものを「回答待ち」にする */
  onMarkWaiting: (rows: Inquiry[]) => Promise<void>;
  onClose: () => void;
}) {
  const { canEdit } = useReadOnly();
  const recipients = useMemo(() => recipientsOf(rows), [rows]);
  const [key, setKey] = useState(recipients[0]?.key ?? '');
  const selected = recipients.find((r) => r.key === key) ?? recipients[0];
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const items = useMemo(() => selected?.rows.filter((r) => !excluded.has(r.id)) ?? [], [selected, excluded]);
  const generated = useMemo(() => (selected && items.length > 0 ? mailText(items, selected) : ''), [selected, items]);
  const [text, setText] = useState(generated);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setText(generated);
    setCopied(false);
  }, [generated]);
  const drafts = items.filter((r) => r.status === 'DRAFT');

  const copy = async () => {
    setError(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      area.current?.select();
      setError('自動でコピーできませんでした。文を選んであるので、そのままコピーしてください');
    }
  };

  if (!selected) {
    return (
      <RecordModal title="メールに貼る文を作る" onClose={onClose} footer={<button type="button" onClick={onClose} className={subtleButton}>閉じる</button>}>
        <p className="text-sm text-gray-600">いま一覧に出ている中に、答えを待っているもの（未送付・回答待ち）がありません。絞り込みを変えてから、もう一度開いてください。</p>
      </RecordModal>
    );
  }

  return (
    <RecordModal
      wide
      title="メールに貼る文を作る"
      icon={<Mail className="h-4 w-4 flex-shrink-0 text-blue-600" />}
      onClose={onClose}
      footer={
        <>
          {canEdit && drafts.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await onMarkWaiting(drafts);
                setBusy(false);
              }}
              className={`${subtleButton} mr-auto`}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              送ったら {drafts.length} 件を「回答待ち」にする
            </button>
          )}
          <button type="button" onClick={onClose} className={subtleButton}>閉じる</button>
          <button type="button" onClick={() => void copy()} disabled={!text} className={primaryButton}>
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? 'コピーしました' : 'コピー'}
          </button>
        </>
      }
    >
      <p className="text-sm text-gray-600">コピーして、ふだんのメールに貼ってください。ここからメールは送られません。</p>
      <div className="grid gap-3 md:grid-cols-[16rem_1fr]">
        <div className="space-y-3">
          <Field label="相手">
            <PickField
              label="相手"
              options={recipients.map((r) => ({
                value: r.key,
                label: `${[r.department, r.person].filter(Boolean).join(' ') || '（相手が未設定）'}（${r.rows.length}件）`,
              }))}
              value={selected.key}
              onChange={setKey}
            />
          </Field>
          <ul className="max-h-40 space-y-1.5 overflow-auto md:max-h-[50vh]">
            {selected.rows.map((r) => (
              <li key={r.id}>
                <label className="flex items-start gap-2 text-xs text-gray-700">
                  <input
                    type="checkbox"
                    checked={!excluded.has(r.id)}
                    onChange={(e) =>
                      setExcluded((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.delete(r.id);
                        else next.add(r.id);
                        return next;
                      })
                    }
                    className="mt-0.5"
                  />
                  {r.title}
                </label>
              </li>
            ))}
          </ul>
        </div>
        <textarea ref={area} value={text} onChange={(e) => { setText(e.target.value); setCopied(false); }} rows={18} aria-label="メールに貼る文" className={`${inputClass} resize-y leading-relaxed`} />
      </div>
      <ErrorNote>{error}</ErrorNote>
    </RecordModal>
  );
}
