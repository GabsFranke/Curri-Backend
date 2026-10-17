-- AlterTable
ALTER TABLE "user_content"."user_job_states" ADD COLUMN     "custom_description" TEXT,
ADD COLUMN     "custom_description_updated_at" TIMESTAMPTZ(3);
