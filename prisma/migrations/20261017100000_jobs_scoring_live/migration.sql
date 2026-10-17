-- Jobs scoring v3 replaces the old scorer: no shadow columns. Each score
-- records the profile reading it read and the version of the scoring rules.
ALTER TABLE "user_content"."user_job_states" DROP COLUMN "match_v3_overall",
DROP COLUMN "match_v3_reading_id",
DROP COLUMN "match_v3_score",
DROP COLUMN "match_v3_scored_at",
ADD COLUMN     "match_reading_id" TEXT,
ADD COLUMN     "match_scorer_version" INTEGER;

-- New tier cut points: strong >= 80, moderate >= 70, weak below. Stored
-- tiers of existing scores follow them, so the tier filter and the badges
-- agree until those scores are refreshed.
UPDATE "user_content"."user_job_states"
SET "match_tier" = CASE
    WHEN "match_overall" >= 80 THEN 'strong'
    WHEN "match_overall" >= 70 THEN 'moderate'
    ELSE 'weak'
  END
WHERE "match_overall" IS NOT NULL;
