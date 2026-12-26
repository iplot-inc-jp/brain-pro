-- CreateEnum
CREATE TYPE "CrmThreadKind" AS ENUM ('CHAT', 'MEETING');

-- AlterTable
ALTER TABLE "ipro_activity_documents" ADD COLUMN     "origin" TEXT;

-- AlterTable
ALTER TABLE "ipro_activity_messages" ADD COLUMN     "origin" TEXT;

-- CreateTable
CREATE TABLE "crm_connections" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "secret_enc" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_received_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_companies" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "project_id" TEXT,
    "last_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_inbox_threads" (
    "id" TEXT NOT NULL,
    "connection_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "kind" "CrmThreadKind" NOT NULL,
    "key" TEXT NOT NULL,
    "platform" TEXT,
    "external_id" TEXT NOT NULL,
    "title" TEXT,
    "deals" JSONB,
    "last_at" TIMESTAMP(3) NOT NULL,
    "item_count" INTEGER NOT NULL DEFAULT 0,
    "project_id" TEXT,
    "customer_changed" BOOLEAN NOT NULL DEFAULT false,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "placed_project_id" TEXT,
    "occurrence_id" TEXT,
    "pending" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_inbox_threads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_inbox_items" (
    "id" TEXT NOT NULL,
    "thread_id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "data" JSONB NOT NULL,
    "placed" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_inbox_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_meeting_records" (
    "id" TEXT NOT NULL,
    "occurrence_id" TEXT NOT NULL,
    "sent" JSONB NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_meeting_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crm_connections_organization_id_key" ON "crm_connections"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_connections_token_hash_key" ON "crm_connections"("token_hash");

-- CreateIndex
CREATE INDEX "crm_companies_project_id_idx" ON "crm_companies"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_companies_connection_id_external_id_key" ON "crm_companies"("connection_id", "external_id");

-- CreateIndex
CREATE INDEX "crm_inbox_threads_connection_id_last_at_idx" ON "crm_inbox_threads"("connection_id", "last_at");

-- CreateIndex
CREATE INDEX "crm_inbox_threads_company_id_idx" ON "crm_inbox_threads"("company_id");

-- CreateIndex
CREATE INDEX "crm_inbox_threads_project_id_idx" ON "crm_inbox_threads"("project_id");

-- CreateIndex
CREATE INDEX "crm_inbox_threads_placed_project_id_idx" ON "crm_inbox_threads"("placed_project_id");

-- CreateIndex
CREATE INDEX "crm_inbox_threads_occurrence_id_idx" ON "crm_inbox_threads"("occurrence_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_inbox_threads_connection_id_key_key" ON "crm_inbox_threads"("connection_id", "key");

-- CreateIndex
CREATE INDEX "crm_inbox_items_thread_id_placed_idx" ON "crm_inbox_items"("thread_id", "placed");

-- CreateIndex
CREATE INDEX "crm_inbox_items_thread_id_occurred_at_idx" ON "crm_inbox_items"("thread_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "crm_inbox_items_thread_id_external_id_key" ON "crm_inbox_items"("thread_id", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "crm_meeting_records_occurrence_id_key" ON "crm_meeting_records"("occurrence_id");

-- AddForeignKey
ALTER TABLE "crm_connections" ADD CONSTRAINT "crm_connections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_companies" ADD CONSTRAINT "crm_companies_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "crm_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_companies" ADD CONSTRAINT "crm_companies_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbox_threads" ADD CONSTRAINT "crm_inbox_threads_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "crm_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbox_threads" ADD CONSTRAINT "crm_inbox_threads_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "crm_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbox_threads" ADD CONSTRAINT "crm_inbox_threads_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbox_threads" ADD CONSTRAINT "crm_inbox_threads_placed_project_id_fkey" FOREIGN KEY ("placed_project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbox_threads" ADD CONSTRAINT "crm_inbox_threads_occurrence_id_fkey" FOREIGN KEY ("occurrence_id") REFERENCES "meeting_occurrences"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_inbox_items" ADD CONSTRAINT "crm_inbox_items_thread_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "crm_inbox_threads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_meeting_records" ADD CONSTRAINT "crm_meeting_records_occurrence_id_fkey" FOREIGN KEY ("occurrence_id") REFERENCES "meeting_occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;

