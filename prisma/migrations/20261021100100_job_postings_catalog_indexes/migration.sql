-- The catalog indexes of job_postings, and nothing else, so production can
-- run them by hand without locking writes: each statement below as
-- CREATE INDEX CONCURRENTLY (outside a transaction), then
--   npx prisma migrate resolve --applied 20261021100100_job_postings_catalog_indexes
--
-- Every index but the first is partial, so Prisma's differ does not see it
-- and the schema does not declare it. Queries repeat each predicate as
-- written here (the four site names as literals, in this order): a partial
-- index is used only when the planner can prove its predicate.

-- CreateIndex
-- The board search's rare words (declared in the schema).
CREATE INDEX "job_postings_search_words_idx" ON "user_content"."job_postings" USING GIN ("search_words");

-- The board search's order: a site's described postings newest first,
-- undated last; each age branch of the search is one range of it.
CREATE INDEX "job_postings_board_search_idx"
  ON "user_content"."job_postings" ("source", "posted_at" DESC NULLS LAST, "id")
  WHERE "description_complete";

-- The description backlog and the warm check: postings without their full
-- text, remote first, then newest.
CREATE INDEX "job_postings_undescribed_idx"
  ON "user_content"."job_postings" ("source", "is_remote" DESC, "posted_at" DESC NULLS LAST, "id")
  WHERE NOT "description_complete";

-- The prune of closed postings.
CREATE INDEX "job_postings_closed_idx"
  ON "user_content"."job_postings" ("source", "expires_at")
  WHERE "expires_at" IS NOT NULL;

-- The startup backfill: postings stored before a derived column existed.
CREATE INDEX "job_postings_underived_idx"
  ON "user_content"."job_postings" ("id")
  WHERE "seniority" IS NULL OR "search_words" IS NULL;

-- The USD recompute's walk by id over postings with a salary.
CREATE INDEX "job_postings_salary_idx"
  ON "user_content"."job_postings" ("id")
  WHERE "salary_min" IS NOT NULL OR "salary_max" IS NOT NULL;

-- The link scan: postings of other sources than the four board sites,
-- by when they were last written.
CREATE INDEX "job_postings_link_scan_idx"
  ON "user_content"."job_postings" ("updated_at")
  WHERE "source" NOT IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters');
