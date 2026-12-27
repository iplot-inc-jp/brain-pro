'use client';

import { useRef } from 'react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface SheetMenuItem {
  label: string;
  keys?: string;
  danger?: boolean;
  onSelect: () => void;
}

/** キーの名前。Mac では ⌘、ほかでは Ctrl。 */
export const commandKey = (letter: string) =>
  /Mac|iPhone|iPad/.test(navigator.platform) ? `⌘ + ${letter}` : `Ctrl + ${letter}`;

/** 表の右クリックのメニュー。押した場所に開き、閉じたら表の入力に戻る。 */
export function SheetMenu({ at, groups, onClose, onReturn }: {
  at: { x: number; y: number };
  groups: SheetMenuItem[][];
  onClose: () => void;
  onReturn: () => void;
}) {
  const leaving = useRef(false);
  return (
    <DropdownMenu open modal={false} onOpenChange={(open) => !open && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed h-px w-px" style={{ left: at.x, top: at.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={2}
        aria-label="選んだところの操作"
        className="min-w-[14rem]"
        onContextMenu={(e) => e.preventDefault()}
        onInteractOutside={() => {
          leaving.current = true;
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (!leaving.current) onReturn();
        }}
      >
        {groups.filter((items) => items.length > 0).map((items, i) => (
          <div key={i}>
            {i > 0 && <DropdownMenuSeparator />}
            {items.map(({ label, keys, danger, onSelect }) => (
              <DropdownMenuItem key={label} onSelect={onSelect} className={danger ? 'text-red-700 focus:text-red-700' : undefined}>
                {label}
                {keys && <DropdownMenuShortcut className="pl-6 tracking-normal">{keys}</DropdownMenuShortcut>}
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
