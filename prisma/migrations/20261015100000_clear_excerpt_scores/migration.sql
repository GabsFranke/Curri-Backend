-- Jobs whose description is only the source's short excerpt (Careerjet,
-- description_complete = false) are no longer scored unless the user pasted
-- the full description: an excerpt yields a requirement or two and no
-- years, so its score read high for no reason. Clear those scores:
-- 1. every score of an excerpt with no pasted description;
-- 2. every score made from the excerpt before the user pasted the full
--    description. The old matcher stored "limitedDescription": true in
--    match_score exactly for scores made from an excerpt (a score of pasted
--    text never had it), so the flag alone finds them, whatever the posting.
-- Only scored rows are touched (the score columns are written and cleared
-- together). Data only.
UPDATE "user_content"."user_job_states" AS s
SET
  "match_overall" = NULL,
  "match_tier" = NULL,
  "match_score" = NULL,
  "match_scored_at" = NULL,
  "match_profile_fingerprint" = NULL,
  "match_content_hash" = NULL
WHERE (
    s."match_score" IS NOT NULL
    OR s."match_scored_at" IS NOT NULL
    OR s."match_overall" IS NOT NULL
  )
  AND (
    (
      s."custom_description" IS NULL
      AND EXISTS (
        SELECT 1
        FROM "user_content"."job_postings" AS p
        WHERE p."id" = s."posting_id"
          AND p."description_complete" = false
      )
    )
    OR s."match_score" ->> 'limitedDescription' = 'true'
  );
