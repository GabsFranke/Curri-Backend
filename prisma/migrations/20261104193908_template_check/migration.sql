-- AlterTable
ALTER TABLE "user_content"."templates" ADD COLUMN     "check_report" JSONB,
ADD COLUMN     "checked_at" TIMESTAMP(3),
ADD COLUMN     "has_photo_spot" BOOLEAN NOT NULL DEFAULT false;
