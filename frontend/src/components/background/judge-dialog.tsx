'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CharterCriterion } from '@/lib/charter-details';
import { normalizeSide, sideMeta, type Stakeholder } from '@/lib/stakeholders';

const FIELD =
  'h-9 w-full min-w-0 rounded-md border border-gray-300 bg-white px-2.5 text-sm text-gray-800 placeholder:text-gray-400 focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

/** 判定する人を、ステークホルダー管理に登録した人から選ぶ（何人でも）。 */
export function JudgeDialog({
  label,
  value,
  people,
  stakeholderPage,
  onSave,
  onClose,
}: {
  label: string;
  value: Pick<CharterCriterion, 'judgeIds' | 'judge'>;
  people: readonly Stakeholder[];
  stakeholderPage: string;
  onSave: (value: Pick<CharterCriterion, 'judgeIds' | 'judge'>) => void;
  onClose: () => void;
}) {
  // 登録から消えた人は、ここで選び直したときに外れる。
  const [ids, setIds] = useState(() => value.judgeIds.filter((id) => people.some((person) => person.id === id)));
  const [note, setNote] = useState(value.judge);
  const [query, setQuery] = useState('');

  const word = query.trim().toLowerCase();
  const found = people.filter((person) =>
    [person.name, person.affiliation, person.role].some((text) => (text ?? '').toLowerCase().includes(word)),
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-base">{label}</DialogTitle>
          <DialogDescription>ステークホルダー管理に登録した人から選びます（何人でも）。</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ judge: note.trim(), judgeIds: ids });
            onClose();
          }}
        >
          <input
            aria-label="名前・所属・役割で探す"
            placeholder="名前・所属・役割で探す"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // 探している途中の Enter で、決めたことにしない。
            onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
            className={FIELD}
          />
          <div className="max-h-[40vh] overflow-y-auto rounded-md border border-gray-200">
            {found.length === 0 && (
              <p className="p-4 text-center text-sm text-gray-500">
                {people.length === 0 ? 'まだ誰も登録されていません。' : '見つかりませんでした。'}
              </p>
            )}
            {found.map((person) => {
              const side = sideMeta[normalizeSide(person.side)];
              return (
                <label
                  key={person.id}
                  className="flex cursor-pointer items-start gap-2 border-b border-gray-100 px-3 py-2 last:border-b-0 hover:bg-blue-50"
                >
                  <input
                    type="checkbox"
                    checked={ids.includes(person.id)}
                    onChange={(e) =>
                      setIds((now) => (e.target.checked ? [...now, person.id] : now.filter((id) => id !== person.id)))
                    }
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span className="min-w-0 flex-1 text-sm text-gray-800">
                    {person.name}
                    {person.affiliation && <span className="block text-xs text-gray-500">{person.affiliation}</span>}
                  </span>
                  <span className={`shrink-0 rounded border px-1.5 text-xs ${side.badge}`}>{side.short}</span>
                </label>
              );
            })}
          </div>
          <label className="block text-xs font-medium text-gray-600">
            登録していない相手
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="例：外部の監査役"
              className={`${FIELD} mt-1 font-normal`}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={stakeholderPage} className="mr-auto inline-flex items-center gap-1 text-xs text-primary hover:underline">
              <ExternalLink className="h-3 w-3" />
              人の登録・編集はステークホルダー管理で
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
            >
              やめる
            </button>
            <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white">
              決める
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
