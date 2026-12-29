import {
  BookOpenText,
  Brain,
  DatabaseZap,
  FileStack,
  FolderTree,
  Landmark,
  LibraryBig,
  ListTodo,
  MessageSquareText,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import { BACKGROUND_SECTIONS } from '@/components/background/sections'

/** tab: ページ内のタブ（?tab=） / hash: 長いページの中の場所（#id）。場所は、その中の項目を children に持てる */
export type ProjectNavigationPlace = { name: string; hash: string }
export type ProjectNavigationChild =
  | { name: string; tab: string; hash?: undefined; children?: undefined }
  | (ProjectNavigationPlace & { tab?: undefined; children?: ProjectNavigationPlace[] })

export type ProjectNavigationItem = {
  name: string
  href: string
  icon: LucideIcon
  children?: ProjectNavigationChild[]
}

export type ProjectNavigationGroup = {
  label: string
  items: ProjectNavigationItem[]
}

export function buildKnowledgeNavigation(projectId: string): {
  background: ProjectNavigationGroup
  knowledge: ProjectNavigationGroup
} {
  const base = `/dashboard/projects/${encodeURIComponent(projectId)}`
  return {
    background: {
      label: '背景・目的',
      items: [
        {
          name: '背景・目的',
          href: `${base}/background`,
          icon: Landmark,
          children: BACKGROUND_SECTIONS.map(({ id, label, children }) => ({
            name: label,
            hash: id,
            children: children?.map((child) => ({ name: child.label, hash: child.id })),
          })),
        },
      ],
    },
    knowledge: {
      label: 'ナレッジ',
      items: [
        { name: 'チャット履歴', href: `${base}/knowledge/chat-history`, icon: MessageSquareText },
        { name: 'リソース履歴', href: `${base}/knowledge/resource-history`, icon: LibraryBig },
        { name: 'フォルダ', href: `${base}/knowledge/folders`, icon: FolderTree },
        { name: '文書閲覧', href: `${base}/knowledge/documents`, icon: BookOpenText },
        { name: 'ナレッジ取込', href: `${base}/knowledge/ingestion`, icon: FileStack },
        { name: 'ナレッジグラフ', href: `${base}/knowledge/graph`, icon: Brain },
        {
          name: 'ナレッジ一覧編集',
          href: `${base}/knowledge/list`,
          icon: ListTodo,
          children: [
            { name: 'ノード', tab: 'nodes' },
            { name: '文書', tab: 'documents' },
            { name: '関係', tab: 'relations' },
          ],
        },
        { name: 'RAG索引', href: `${base}/rag`, icon: DatabaseZap },
        { name: 'ナレッジ設定', href: `${base}/knowledge/settings`, icon: Settings },
      ],
    },
  }
}
