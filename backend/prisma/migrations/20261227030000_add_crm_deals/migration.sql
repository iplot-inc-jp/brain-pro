-- AlterTable
ALTER TABLE "crm_inbox_threads" ADD COLUMN     "deal_changed" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "crm_deals" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "project_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_deals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_thread_deals" (
    "id" TEXT NOT NULL,
    "thread_id" TEXT NOT NULL,
    "deal_id" TEXT NOT NULL,

    CONSTRAINT "crm_thread_deals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_deals_company_id_idx" ON "crm_deals"("company_id");

-- CreateIndex
CREATE INDEX "crm_deals_project_id_idx" ON "crm_deals"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_deals_connection_id_external_id_key" ON "crm_deals"("connection_id", "external_id");

-- CreateIndex
CREATE INDEX "crm_thread_deals_deal_id_idx" ON "crm_thread_deals"("deal_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_thread_deals_thread_id_deal_id_key" ON "crm_thread_deals"("thread_id", "deal_id");

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "crm_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_deals" ADD CONSTRAINT "crm_deals_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_thread_deals" ADD CONSTRAINT "crm_thread_deals_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "crm_inbox_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_thread_deals" ADD CONSTRAINT "crm_thread_deals_deal_id_fkey" FOREIGN KEY ("deal_id") REFERENCES "crm_deals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

