-- CreateTable
CREATE TABLE "user_content"."board_jobs" (
    "id" TEXT NOT NULL,
    "board_id" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "company" TEXT,
    "url" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "is_remote" BOOLEAN NOT NULL,
    "remote_scope" TEXT,
    "location_restrictions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "country" TEXT,
    "posted_at" TIMESTAMPTZ(3),
    "source_updated_at" TIMESTAMPTZ(3),
    "office_names" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "details" JSONB NOT NULL DEFAULT '{}',
    "description" TEXT,
    "description_source_updated_at" TIMESTAMPTZ(3),
    "search_words" TEXT[],
    "row_hash" TEXT NOT NULL,
    "missed_reads" INTEGER NOT NULL DEFAULT 0,
    "description_failures" INTEGER NOT NULL DEFAULT 0,
    "description_failed_at" TIMESTAMPTZ(3),
    "first_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "board_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "board_jobs_search_words_idx" ON "user_content"."board_jobs" USING GIN ("search_words");

-- CreateIndex
CREATE INDEX "board_jobs_board_id_idx" ON "user_content"."board_jobs"("board_id");

-- CreateIndex
CREATE UNIQUE INDEX "board_jobs_site_external_id_key" ON "user_content"."board_jobs"("site", "external_id");

-- AddForeignKey
ALTER TABLE "user_content"."board_jobs" ADD CONSTRAINT "board_jobs_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "user_content"."company_boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written indexes. Prisma cannot declare NULLS LAST or a partial index.
-- The search's ordering: a site's jobs newest first, undated last; each age
-- branch of the search query is one range of it. The schema declares it as
-- (site, posted_at(sort: Desc), id) under this name, so the differ keeps it.
CREATE INDEX "board_jobs_site_posted_idx"
  ON "user_content"."board_jobs" ("site", "posted_at" DESC NULLS LAST, "id");

-- The description backlog: never-described jobs not parked by a failed
-- detail call, remote first, then newest (partial: invisible to the differ).
CREATE INDEX "board_jobs_undescribed_idx"
  ON "user_content"."board_jobs" ("site", "is_remote" DESC, "posted_at" DESC NULLS LAST)
  WHERE "description" IS NULL AND "description_failed_at" IS NULL;
