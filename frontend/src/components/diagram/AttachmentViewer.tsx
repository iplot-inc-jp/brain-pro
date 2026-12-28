import { nodeAttachmentApi, type AttachmentMeta } from '@/lib/node-attachments';
import { inferMediaKind } from '@/lib/diagram-media';
import { FileText } from 'lucide-react';
import { FileFrame, FileImage, FileLink, FileVideo } from '@/components/ui/protected-file';

export function AttachmentViewer({ attachment }: { attachment: AttachmentMeta }) {
  const url = nodeAttachmentApi.fileUrl(attachment.id);
  const kind = inferMediaKind(attachment.mimeType);
  if (kind === 'image') {
    return <FileImage src={url} alt={attachment.filename} className="max-h-80 w-full rounded bg-gray-100 object-contain" />;
  }
  if (kind === 'video') {
    return <FileVideo src={url} controls className="max-h-80 w-full rounded bg-black" />;
  }
  if (kind === 'pdf') {
    return <FileFrame src={url} title={attachment.filename} className="h-80 w-full rounded border" />;
  }
  return (
    <FileLink href={url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-blue-600 underline">
      <FileText className="h-4 w-4" /> {attachment.displayName || attachment.filename}
    </FileLink>
  );
}
