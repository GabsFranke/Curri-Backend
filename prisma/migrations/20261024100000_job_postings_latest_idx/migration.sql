-- The public board's latest jobs: every posting newest first by its posted
-- date, else its first-seen date, then id. The latest-jobs read walks it in
-- order and stops at 2,000 matches, with no sort.
--
-- An expression index, so the schema does not declare it and Prisma's
-- differ does not see it. Production runs it by hand without locking
-- writes, after the catalog migrations and the board jobs' first fill:
--   CREATE INDEX CONCURRENTLY "job_postings_latest_idx" ON "user_content"."job_postings" ((coalesce("posted_at", "first_seen_at")) DESC, "id");
--   npx prisma migrate resolve --applied 20261024100000_job_postings_latest_idx
CREATE INDEX "job_postings_latest_idx"
  ON "user_content"."job_postings" ((coalesce("posted_at", "first_seen_at")) DESC, "id");
