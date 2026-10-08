-- AlterTable
ALTER TABLE "user_content"."saved_job_searches" ADD COLUMN     "ai_query_keys" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "sort" TEXT;

