-- Jobs scoring: a match judge (one fast-model call per job, reading the
-- whole profile) replaces the code matcher. The profile reading, its items
-- and the phrase embedding cache are no longer used, nor is the reading a
-- score read.
ALTER TABLE "user_content"."user_job_states" DROP COLUMN "match_reading_id";

DROP TABLE "user_content"."profile_reading_items";

DROP TABLE "user_content"."profile_readings";

DROP TABLE "user_content"."phrase_embeddings";

-- The judge's tier cut points: strong >= 80, moderate >= 60, weak below.
-- Stored tiers of existing scores follow them, so the tier filter and the
-- badges agree until those scores are re-scored.
UPDATE "user_content"."user_job_states"
SET "match_tier" = CASE
    WHEN "match_overall" >= 80 THEN 'strong'
    WHEN "match_overall" >= 60 THEN 'moderate'
    ELSE 'weak'
  END
WHERE "match_overall" IS NOT NULL;
