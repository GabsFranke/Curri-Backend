-- AlterTable: Jobs For You scoring settings. Existing rows get auto-score on
-- with a $1.00 limit from the column defaults (no table rewrite).
ALTER TABLE "user_content"."jobs_user_settings" ADD COLUMN     "auto_score" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "auto_score_limit_cents" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "score_settings_updated_at" TIMESTAMPTZ(3);
