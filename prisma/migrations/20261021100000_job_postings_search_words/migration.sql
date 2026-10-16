-- AlterTable
-- matchWordSet(title) of every posting, set by listingToPostingData for
-- every source; null = not derived yet (stored before this column; the
-- posting backfill fills it). No default, so adding it rewrites no row.
ALTER TABLE "user_content"."job_postings" ADD COLUMN     "search_words" TEXT[];

-- Autovacuum and analyze after 2% of the rows change: the default 20%
-- waits for about 200,000 dead rows at a million postings.
ALTER TABLE "user_content"."job_postings" SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_analyze_scale_factor = 0.02
);
