import Link from 'next/link'
import { CornerDownRight } from 'lucide-react'
import type { KnowledgeLibraryResultItem } from '@/lib/knowledge-library'

/** 検索語が見つかった章へのリンク。押すと、文書のその場所が開く。 */
export function SearchMatches({ item }: { item: Pick<KnowledgeLibraryResultItem, 'sourcePageUrl' | 'matches'> }) {
  if (!item.matches?.length) return null
  return (
    <ul className="mt-2 space-y-1" aria-label="該当する章">
      {item.matches.map((match) => (
        <li key={match.line}>
          <Link
            href={`${item.sourcePageUrl}#L${match.line}`}
            onClick={(event) => event.stopPropagation()}
            className="flex items-start gap-1.5 rounded px-1.5 py-1 text-xs leading-5 hover:bg-blue-50"
          >
            <CornerDownRight className="mt-1 h-3 w-3 flex-shrink-0 text-gray-400" />
            <span className="min-w-0">
              <span className="font-semibold text-blue-700">{match.heading ?? '文書の冒頭'}</span>
              {match.snippet !== match.heading && <span className="ml-2 text-gray-600">{match.snippet}</span>}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
