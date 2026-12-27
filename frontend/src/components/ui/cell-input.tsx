'use client';

import { forwardRef, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * 表の欄に置く、1つの値の入力。`<input>` と同じに使える。
 * `<input>` は長い文字が切れるので、折り返して全部見える textarea で作る。改行は入らず、Enter で書き終わる。
 */
export const CellInput = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function CellInput(
  { className, onChange, onKeyDown, ...props },
  ref,
) {
  return (
    <textarea
      {...props}
      ref={ref}
      rows={1}
      className={cn('block resize-none overflow-hidden [field-sizing:content]', className)}
      onChange={(e) => {
        if (/[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*[\r\n]+\s*/g, ' ');
        onChange?.(e);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.defaultPrevented) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
});
