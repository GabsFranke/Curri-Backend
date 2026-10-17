-- The board index writes its jobs into job_postings. Two side tables keep
-- what only board jobs have: which boards list a posting (board_listings)
-- and the job's notes on each posting (board_posting_state). Both start
-- empty: plain DDL.

-- CreateTable
CREATE TABLE "user_content"."board_listings" (
    "board_id" TEXT NOT NULL,
    "posting_id" TEXT NOT NULL,
    "missed_reads" INTEGER NOT NULL DEFAULT 0,
    "first_listed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "board_listings_pkey" PRIMARY KEY ("board_id","posting_id")
);

-- CreateTable
CREATE TABLE "user_content"."board_posting_state" (
    "posting_id" TEXT NOT NULL,
    "row_hash" TEXT NOT NULL,
    "written_at" TIMESTAMP(3) NOT NULL,
    "source_updated_at" TIMESTAMPTZ(3),
    "office_names" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "description_source_updated_at" TIMESTAMPTZ(3),
    "description_failures" INTEGER NOT NULL DEFAULT 0,
    "description_failed_at" TIMESTAMPTZ(3),

    CONSTRAINT "board_posting_state_pkey" PRIMARY KEY ("posting_id")
);

-- CreateIndex
-- The other boards of a posting, its owner, and the NOT EXISTS checks.
CREATE INDEX "board_listings_posting_id_idx" ON "user_content"."board_listings"("posting_id", "board_id");

-- AddForeignKey
ALTER TABLE "user_content"."board_listings" ADD CONSTRAINT "board_listings_board_id_fkey" FOREIGN KEY ("board_id") REFERENCES "user_content"."company_boards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."board_listings" ADD CONSTRAINT "board_listings_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "user_content"."job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."board_posting_state" ADD CONSTRAINT "board_posting_state_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "user_content"."job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Autovacuum and analyze after 2% of the rows change, as on job_postings.
ALTER TABLE "user_content"."board_listings" SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);
ALTER TABLE "user_content"."board_posting_state" SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);
