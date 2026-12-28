'use client';

import { FileText, Package, Paperclip, StickyNote, Table2 } from 'lucide-react';
import { EditGate } from '@/components/edit-gate';
import { IoAttachmentsPanel } from '@/components/masters/IoAttachmentsPanel';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { INFORMATION_CATEGORY_LABELS, type InformationCategory } from '@/lib/dfd';
import type { FlowInformation } from '@/lib/flow-definition';

const ICONS = { INFORMATION: StickyNote, OBJECT: Package, DOCUMENT: FileText };

export function InformationIcon({ category }: { category: InformationCategory | null }) {
  const Icon = category ? ICONS[category] : Table2;
  return <Icon className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />;
}

/** 「帳票・見本2件」。帳票は、見本が無いことも分かるように出す */
export function describeInformation({ category, fileCount }: Pick<FlowInformation, 'category' | 'fileCount'>): string {
  const files = category === 'DOCUMENT' ? (fileCount > 0 ? `見本${fileCount}件` : '見本なし') : fileCount > 0 ? `ファイル${fileCount}件` : '';
  return [INFORMATION_CATEGORY_LABELS[category], files].filter(Boolean).join('・');
}

/** INPUT/OUTPUT の名前。押すと、付いているファイル（帳票の見本など）を見て、足せる */
export function InformationName({ item, onOpen }: { item: FlowInformation; onOpen: (item: FlowInformation) => void }) {
  const about = describeInformation(item);
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-label={`${item.name}（${about}）`}
      title={about}
      className="inline-flex min-w-0 items-center gap-1 rounded text-left text-gray-900 hover:text-blue-700 hover:underline"
    >
      <InformationIcon category={item.category} />
      <span className="min-w-0 break-words">{item.name}</span>
      {item.fileCount > 0 && (
        <span className="inline-flex shrink-0 items-center text-xs text-gray-500">
          <Paperclip className="h-3 w-3" />
          {item.fileCount}
        </span>
      )}
      {item.category === 'DOCUMENT' && item.fileCount === 0 && <span className="shrink-0 text-xs text-gray-500">見本なし</span>}
    </button>
  );
}

/** 帳票の見本などのファイル。共通マスタの「INPUT/OUTPUT」で見えるものと同じ */
export function InformationFilesDialog({
  projectId,
  item,
  onClose,
  onChanged,
}: {
  projectId: string;
  item: FlowInformation;
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{item.name}</DialogTitle>
          <DialogDescription>
            {INFORMATION_CATEGORY_LABELS[item.category]}の{item.category === 'DOCUMENT' ? '見本' : 'ファイル'}。ここで追加すると、同じ{INFORMATION_CATEGORY_LABELS[item.category]}を使う他の業務フローにも表示されます。
          </DialogDescription>
        </DialogHeader>
        <EditGate dim={false}>
          <IoAttachmentsPanel
            projectId={projectId}
            informationTypeId={item.id}
            expanded
            folderCandidates={[]}
            onFoldersSeen={() => undefined}
            onCountChange={(count) => count !== item.fileCount && onChanged()}
          />
        </EditGate>
      </DialogContent>
    </Dialog>
  );
}
