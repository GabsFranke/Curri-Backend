-- The one-time free match becomes an allowance of free scores counted per
-- job: jobs_used of the 25 a user has, any score taking from it first. A
-- user without a row has used none. Every row already here claimed the
-- old one-time free match, so it counts as all 25 used.
ALTER TABLE "user_content"."jobs_free_match_claims"
  ADD COLUMN "jobs_used" INTEGER NOT NULL DEFAULT 0;

UPDATE "user_content"."jobs_free_match_claims" SET "jobs_used" = 25;
