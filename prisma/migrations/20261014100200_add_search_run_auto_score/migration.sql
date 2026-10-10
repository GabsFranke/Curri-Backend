-- AlterTable: the auto-score consent snapshot and outcome of a search run.
-- Older runs read auto_score = false (no auto-score outcome).
ALTER TABLE "user_content"."job_search_runs" ADD COLUMN     "auto_score" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "auto_score_limit_cents" INTEGER,
ADD COLUMN     "auto_score_outcome" JSONB;
