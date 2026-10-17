-- AlterTable
ALTER TABLE "user_content"."job_postings" ADD COLUMN     "country" TEXT,
ADD COLUMN     "expires_at" TIMESTAMPTZ(3),
ADD COLUMN     "location_restrictions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "remote_scope" TEXT,
ADD COLUMN     "timezone_restrictions" DOUBLE PRECISION[] NOT NULL DEFAULT ARRAY[]::DOUBLE PRECISION[];

-- AlterTable
ALTER TABLE "user_content"."job_search_runs" ADD COLUMN     "locations" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "user_content"."jobs_user_settings" ADD COLUMN     "draft_locations" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "user_content"."saved_job_searches" ADD COLUMN     "locations" JSONB NOT NULL DEFAULT '[]';

-- Backfill: postings stored before providers reported reach. A remote one
-- has no data on who may apply.
UPDATE "user_content"."job_postings"
SET "remote_scope" = 'unknown'
WHERE "is_remote";

-- Backfill: JSearch builds an on-site location as "City, State, CC", ending
-- with the job's ISO country code. Only that three-part form is read: in
-- "City, ST" (no country reported) the code is a state, not a country.
UPDATE "user_content"."job_postings"
SET "country" = substring("location" FROM ', ([A-Z]{2})$')
WHERE NOT "is_remote"
  AND "source" = 'jsearch'
  AND "location" ~ ', [^,]+, [A-Z]{2}$';
