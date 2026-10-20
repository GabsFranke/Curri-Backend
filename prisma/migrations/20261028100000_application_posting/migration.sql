-- Applications tracker: an application may name the Jobs For You posting it
-- was made from, at most one application per user and posting (NULLs never
-- collide). Deleting a posting keeps its applications, without it. No
-- backfill.
-- AlterTable
ALTER TABLE "user_content"."cv_applications" ADD COLUMN     "posting_id" TEXT;

-- CreateIndex
CREATE INDEX "cv_applications_posting_id_idx" ON "user_content"."cv_applications"("posting_id");

-- CreateIndex
CREATE UNIQUE INDEX "cv_applications_auth0_user_id_posting_id_key" ON "user_content"."cv_applications"("auth0_user_id", "posting_id");

-- AddForeignKey
ALTER TABLE "user_content"."cv_applications" ADD CONSTRAINT "cv_applications_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "user_content"."job_postings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
