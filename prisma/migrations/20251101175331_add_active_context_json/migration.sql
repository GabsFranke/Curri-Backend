/*
  Warnings:

  - You are about to drop the column `initial_company_name` on the `chat_sessions` table. All the data in the column will be lost.
  - You are about to drop the column `initial_cv_id` on the `chat_sessions` table. All the data in the column will be lost.
  - You are about to drop the column `initial_cv_name` on the `chat_sessions` table. All the data in the column will be lost.
  - You are about to drop the column `initial_job_description` on the `chat_sessions` table. All the data in the column will be lost.
  - You are about to drop the column `initial_job_post_url` on the `chat_sessions` table. All the data in the column will be lost.
  - You are about to drop the column `initial_job_title` on the `chat_sessions` table. All the data in the column will be lost.

*/

-- Step 1: Add new columns
ALTER TABLE "user_content"."chat_sessions" 
ADD COLUMN "active_context" JSONB,
ADD COLUMN "active_context_updated_at" TIMESTAMP(3);

-- Step 2: Migrate existing data from initial_* fields to active_context JSON
UPDATE "user_content"."chat_sessions"
SET 
  "active_context" = jsonb_build_object(
    'cvId', "initial_cv_id",
    'templateId', NULL,
    'jobTitle', "initial_job_title",
    'companyName', "initial_company_name",
    'jobDescription', "initial_job_description",
    'jobPostUrl', "initial_job_post_url"
  ),
  "active_context_updated_at" = "created_at"
WHERE 
  "initial_cv_id" IS NOT NULL 
  OR "initial_job_title" IS NOT NULL
  OR "initial_company_name" IS NOT NULL
  OR "initial_job_description" IS NOT NULL
  OR "initial_job_post_url" IS NOT NULL;

-- Step 3: Drop old columns
ALTER TABLE "user_content"."chat_sessions" 
DROP COLUMN "initial_company_name",
DROP COLUMN "initial_cv_id",
DROP COLUMN "initial_cv_name",
DROP COLUMN "initial_job_description",
DROP COLUMN "initial_job_post_url",
DROP COLUMN "initial_job_title";
