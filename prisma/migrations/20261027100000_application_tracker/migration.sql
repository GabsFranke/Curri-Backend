-- Applications tracker: an application belongs to a user, may name the CV it
-- was sent with (deleting a CV keeps its applications, without a CV), keeps
-- the stage it closed at, and has a history of status changes.
-- Every backfill is raw SQL, so updated_at is untouched.

-- CreateEnum
CREATE TYPE "user_content"."CvApplicationStage" AS ENUM ('APPLIED', 'INTERVIEWING', 'OFFER');

-- Owner: added nullable, taken from the CV (every existing application has
-- one), then required.
ALTER TABLE "user_content"."cv_applications" ADD COLUMN     "auth0_user_id" TEXT;

UPDATE "user_content"."cv_applications" AS a
SET "auth0_user_id" = m."auth0_user_id"
FROM "user_content"."cv_metadata" AS m
WHERE m."id" = a."cv_metadata_id";

ALTER TABLE "user_content"."cv_applications" ALTER COLUMN "auth0_user_id" SET NOT NULL;

-- The CV becomes optional, and deleting it keeps its applications.
-- DropForeignKey
ALTER TABLE "user_content"."cv_applications" DROP CONSTRAINT "cv_applications_cv_metadata_id_fkey";

-- AlterTable
ALTER TABLE "user_content"."cv_applications" ALTER COLUMN "cv_metadata_id" DROP NOT NULL;

-- Stage: the last open stage. The history of a REJECTED or WITHDRAWN
-- application is unknown, so it keeps APPLIED.
ALTER TABLE "user_content"."cv_applications" ADD COLUMN     "stage" "user_content"."CvApplicationStage" NOT NULL DEFAULT 'APPLIED';

UPDATE "user_content"."cv_applications"
SET "stage" = 'INTERVIEWING'
WHERE "status" = 'INTERVIEWING';

UPDATE "user_content"."cv_applications"
SET "stage" = 'OFFER'
WHERE "status" IN ('OFFER', 'ACCEPTED');

-- CreateTable
CREATE TABLE "user_content"."cv_application_events" (
    "id" TEXT NOT NULL,
    "application_id" TEXT NOT NULL,
    "from_status" "user_content"."CvApplicationStatus",
    "to_status" "user_content"."CvApplicationStatus" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cv_application_events_pkey" PRIMARY KEY ("id")
);

-- History of existing applications: added as APPLIED on the application
-- date and, when the status is another one, a change to it at the last
-- update (never before the application date). No time is after the
-- migration's (UTC, as the timestamp columns hold): an application date
-- in the future counts as now.
INSERT INTO "user_content"."cv_application_events" ("id", "application_id", "from_status", "to_status", "created_at")
SELECT gen_random_uuid()::text, "id", NULL, 'APPLIED', LEAST("application_date", now() AT TIME ZONE 'UTC')
FROM "user_content"."cv_applications";

INSERT INTO "user_content"."cv_application_events" ("id", "application_id", "from_status", "to_status", "created_at")
SELECT gen_random_uuid()::text, "id", 'APPLIED', "status", GREATEST("updated_at", LEAST("application_date", now() AT TIME ZONE 'UTC'))
FROM "user_content"."cv_applications"
WHERE "status" <> 'APPLIED';

-- CreateIndex
CREATE INDEX "cv_application_events_application_id_created_at_idx" ON "user_content"."cv_application_events"("application_id", "created_at");

-- CreateIndex
CREATE INDEX "cv_applications_auth0_user_id_application_date_idx" ON "user_content"."cv_applications"("auth0_user_id", "application_date" DESC);

-- AddForeignKey
ALTER TABLE "user_content"."cv_applications" ADD CONSTRAINT "cv_applications_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."cv_applications" ADD CONSTRAINT "cv_applications_cv_metadata_id_fkey" FOREIGN KEY ("cv_metadata_id") REFERENCES "user_content"."cv_metadata"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."cv_application_events" ADD CONSTRAINT "cv_application_events_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "user_content"."cv_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
