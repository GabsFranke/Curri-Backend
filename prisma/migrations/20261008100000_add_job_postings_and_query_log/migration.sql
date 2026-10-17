-- CreateTable
CREATE TABLE "user_content"."job_postings" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "url" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "is_remote" BOOLEAN NOT NULL DEFAULT false,
    "employment_type" TEXT,
    "salary_min" INTEGER,
    "salary_max" INTEGER,
    "salary_currency" TEXT,
    "posted_at" TIMESTAMP(3),
    "content_hash" TEXT NOT NULL,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_postings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."provider_query_fetches" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "query_key" TEXT NOT NULL,
    "filter_key" TEXT NOT NULL DEFAULT '',
    "posting_ids" TEXT[],
    "fetched_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "provider_query_fetches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_postings_source_external_id_key" ON "user_content"."job_postings"("source", "external_id");

-- CreateIndex
CREATE INDEX "provider_query_fetches_fetched_at_idx" ON "user_content"."provider_query_fetches"("fetched_at");

-- CreateIndex
CREATE UNIQUE INDEX "provider_query_fetches_source_query_key_filter_key_key" ON "user_content"."provider_query_fetches"("source", "query_key", "filter_key");

