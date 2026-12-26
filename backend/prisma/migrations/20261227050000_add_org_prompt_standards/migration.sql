-- AlterTable
ALTER TABLE "rag_prompt_versions" ADD COLUMN     "follows_standard" BOOLEAN,
ADD COLUMN     "note" TEXT;

-- CreateTable
CREATE TABLE "org_prompt_standards" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "system_prompt" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "org_prompt_standards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "org_prompt_standards_organization_id_key_is_active_idx" ON "org_prompt_standards"("organization_id", "key", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "org_prompt_standards_organization_id_key_version_key" ON "org_prompt_standards"("organization_id", "key", "version");

-- AddForeignKey
ALTER TABLE "org_prompt_standards" ADD CONSTRAINT "org_prompt_standards_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "org_prompt_standards" ADD CONSTRAINT "org_prompt_standards_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

