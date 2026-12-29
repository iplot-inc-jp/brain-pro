/** 区画の中の、項目の見出し。右にボタンを置ける。 */
export function SubHead({ title, hint, icon, children }: { title: string; hint?: string; icon?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {icon}
      <h3 className="text-sm font-semibold text-[#050f3e]">{title}</h3>
      {hint && <span className="text-xs text-gray-500">{hint}</span>}
      {children && <span className="ml-auto flex flex-wrap items-center gap-1.5">{children}</span>}
    </div>
  );
}

export const SMALL_BUTTON =
  'inline-flex shrink-0 items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50';
