-- AlterTable
ALTER TABLE "user_content"."chat_sessions" ADD COLUMN     "initial_company_name" TEXT,
ADD COLUMN     "initial_cv_id" TEXT,
ADD COLUMN     "initial_cv_name" TEXT,
ADD COLUMN     "initial_job_description" TEXT,
ADD COLUMN     "initial_job_post_url" TEXT,
ADD COLUMN     "initial_job_title" TEXT;
