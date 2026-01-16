-- AlterTable
ALTER TABLE "user_content"."cv_metadata" ADD COLUMN     "application_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_downloaded_at" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "thumbnail_storage_location_key" TEXT,
ADD COLUMN     "version" TEXT;

-- CreateTable
CREATE TABLE "user_content"."cv_applications" (
    "id" TEXT NOT NULL,
    "cv_metadata_id" TEXT NOT NULL,
    "company_name" TEXT NOT NULL,
    "job_title" TEXT,
    "application_date" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'Applied',
    "notes" TEXT,
    "application_url" TEXT,
    "contact_person" TEXT,
    "follow_up_date" TIMESTAMP(3),
    "priority" TEXT,
    "source" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cv_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cv_applications_cv_metadata_id_idx" ON "user_content"."cv_applications"("cv_metadata_id");

-- CreateIndex
CREATE INDEX "cv_metadata_last_downloaded_at_idx" ON "user_content"."cv_metadata"("last_downloaded_at");

-- CreateIndex
CREATE INDEX "cv_metadata_tags_idx" ON "user_content"."cv_metadata" USING GIN ("tags");

-- AddForeignKey
ALTER TABLE "user_content"."cv_applications" ADD CONSTRAINT "cv_applications_cv_metadata_id_fkey" FOREIGN KEY ("cv_metadata_id") REFERENCES "user_content"."cv_metadata"("id") ON DELETE CASCADE ON UPDATE CASCADE;
