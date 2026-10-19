-- The one-time free match becomes an allowance of free scores counted per
-- job: jobs_used of the 25 a user has, any score taking from it first. A
-- user without a row has used none. A row written without a count is a
-- claim of the old one-time free match, so it counts as all 25 used: every
-- row already here, and every row the previous revision still inserts while
-- a deploy rolls out. The new code always writes jobs_used.
ALTER TABLE "user_content"."jobs_free_match_claims"
  ADD COLUMN "jobs_used" INTEGER NOT NULL DEFAULT 25;

-- A free run is now settled when it ends (charged_at set, cost 0), which
-- gives back the free scores of the jobs it did not score, and the recovery
-- settles every ended run left unsettled. The free match runs that ended
-- before were never settled that way: mark them settled, so the recovery
-- gives nothing back for them.
UPDATE "user_content"."job_match_runs"
SET "charged_at" = COALESCE("finished_at", now() AT TIME ZONE 'UTC'),
    "cost_cents" = 0
WHERE "free"
  AND "charged_at" IS NULL
  AND "status" IN ('completed', 'failed', 'cancelled');
