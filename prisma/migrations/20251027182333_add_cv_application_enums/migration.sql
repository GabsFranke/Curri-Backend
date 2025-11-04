/*
  Warnings:

  - The `status` column on the `cv_applications` table would be dropped and recreated. This will lead to data loss if there is data in the column.
  - The `priority` column on the `cv_applications` table would be dropped and recreated. This will lead to data loss if there is data in the column.

*/
-- CreateEnum
CREATE TYPE "user_content"."CvApplicationStatus" AS ENUM ('APPLIED', 'INTERVIEWING', 'OFFER', 'REJECTED', 'WITHDRAWN', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "user_content"."CvApplicationPriority" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- DropIndex
DROP INDEX "user_content"."cv_metadata_tags_idx";

-- AlterTable
ALTER TABLE "user_content"."cv_applications" DROP COLUMN "status",
ADD COLUMN     "status" "user_content"."CvApplicationStatus" NOT NULL DEFAULT 'APPLIED',
DROP COLUMN "priority",
ADD COLUMN     "priority" "user_content"."CvApplicationPriority";
