/*
  Warnings:

  - You are about to drop the column `job_description_context` on the `cv_metadata` table. All the data in the column will be lost.

*/
-- AlterTable
ALTER TABLE "user_content"."cv_metadata" DROP COLUMN "job_description_context",
ADD COLUMN     "company_name" TEXT,
ADD COLUMN     "job_description" TEXT,
ADD COLUMN     "job_post_url" TEXT,
ADD COLUMN     "job_title" TEXT;
