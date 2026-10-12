-- Jobs whose description is only the source's short excerpt (Careerjet,
-- description_complete = false) are no longer scored unless the user pasted
-- the full description: an excerpt yields a requirement or two and no
-- years, so its score read high for no reason. Clear the scores they have.
-- Data only.
UPDATE "user_content"."user_job_states" AS s
SET
  "match_overall" = NULL,
  "match_tier" = NULL,
  "match_score" = NULL,
  "match_scored_at" = NULL,
  "match_profile_fingerprint" = NULL,
  "match_content_hash" = NULL
FROM "user_content"."job_postings" AS p
WHERE p."id" = s."posting_id"
  AND p."description_complete" = false
  AND s."custom_description" IS NULL;
