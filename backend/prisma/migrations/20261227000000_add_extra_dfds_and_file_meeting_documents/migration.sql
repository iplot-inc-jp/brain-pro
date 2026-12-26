-- AlterEnum
ALTER TYPE "MeetingDocumentKind" ADD VALUE 'FILE';

-- AlterTable
ALTER TABLE "dfd_diagrams" ADD COLUMN     "is_extra" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "order" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "meeting_documents" ADD COLUMN     "attachment_id" TEXT,
ADD COLUMN     "occurrence_id" TEXT;

-- CreateIndex
CREATE INDEX "meeting_documents_occurrence_id_idx" ON "meeting_documents"("occurrence_id");

-- CreateIndex
CREATE INDEX "meeting_documents_attachment_id_idx" ON "meeting_documents"("attachment_id");

-- AddForeignKey
ALTER TABLE "meeting_documents" ADD CONSTRAINT "meeting_documents_occurrence_id_fkey" FOREIGN KEY ("occurrence_id") REFERENCES "meeting_occurrences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "meeting_documents" ADD CONSTRAINT "meeting_documents_attachment_id_fkey" FOREIGN KEY ("attachment_id") REFERENCES "attachments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
