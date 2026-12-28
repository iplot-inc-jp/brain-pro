'use client';

import { useEffect, useRef, useState } from 'react';
import { useReadOnly } from '@/components/read-only-context';
import { cn } from '@/lib/utils';
import { TextToggle } from './text-toggle';

/**
 * 入力欄から離れたときに自動で保存する文章欄。
 *
 *  - 高さは中身に合わせて伸びる（同じ文字を重ねた見えない要素が高さを決める）。
 *    とても長い文章は 28rem で止め、「全文を表示」で広げられる。
 *  - 打っている途中に別の保存結果が届いても、書きかけの文章は上書きしない。
 */
export function AutosaveText({
  label,
  value,
  onSave,
  placeholder,
  rows = 1,
  required = false,
  autoFocus = false,
}: {
  /** 読み上げ用の名前 */
  label: string;
  value: string;
  /** 前後の空白を除いた値。空にしたときは ''。 */
  onSave: (value: string) => void;
  placeholder?: string;
  /** 空のときの行数 */
  rows?: number;
  /** 空のままにできない欄（空にして離れたら元に戻す） */
  required?: boolean;
  autoFocus?: boolean;
}) {
  const { canEdit } = useReadOnly();
  const [draft, setDraft] = useState(value);
  const shown = useRef(value);
  const sizer = useRef<HTMLDivElement>(null);
  const [isLong, setIsLong] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const before = shown.current;
    shown.current = value;
    setDraft((now) => (now === before || now.trim() === value.trim() ? value : now));
  }, [value]);

  useEffect(() => {
    // 上限で切れているか。全文を出している間は測れないので、前の結果を使う。
    if (expanded) return;
    const measure = () => {
      const el = sizer.current;
      if (el) setIsLong(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [draft, expanded]);

  // 1行の欄は高さ 36px（となりに並ぶ選択欄 h-9 とそろえる）
  const box =
    '[grid-area:1/1] w-full min-w-0 rounded-md border px-2.5 py-1.5 text-sm leading-[1.375rem] text-gray-800';

  return (
    <div className="min-w-0 space-y-1">
      <div className="grid min-w-0">
        <div
          ref={sizer}
          aria-hidden="true"
          className={cn(
            box,
            'pointer-events-none invisible overflow-hidden whitespace-pre-wrap break-words',
            !expanded && 'max-h-[28rem]',
          )}
        >
          {/* 末尾の改行の分も高さに入れるため、空白を1つ足す */}
          {`${draft || (canEdit ? placeholder : '') || ''} `}
        </div>
        <textarea
          aria-label={label}
          value={draft}
          rows={rows}
          autoFocus={autoFocus}
          placeholder={canEdit ? placeholder : '（未記入）'}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            const next = draft.trim();
            if (next === value.trim()) return;
            if (required && !next) setDraft(value);
            else onSave(next);
          }}
          className={cn(
            box,
            'resize-none border-gray-200 bg-white placeholder:text-gray-400 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary',
          )}
        />
      </div>
      {isLong && (
        <TextToggle onToggle={() => setExpanded((now) => !now)}>{expanded ? '折りたたむ' : '全文を表示'}</TextToggle>
      )}
    </div>
  );
}
