-- CV gallery: restore after archive, and two facets to group CVs by.
-- status_before_archive: the status an archive replaced, which restore puts
-- back (null restores to DRAFT, as for every CV archived before this).
-- seniority: from the job title (classifySeniority); the application fills
-- it for existing CVs at startup, since the classifier is TypeScript.
-- role_category: one of ROLE_CATEGORIES, from the cached extraction of the
-- posting a Tailor CV wrote onto the CV.
-- AlterTable
ALTER TABLE "user_content"."cv_metadata" ADD COLUMN     "role_category" TEXT,
ADD COLUMN     "seniority" TEXT,
ADD COLUMN     "status_before_archive" "user_content"."CvStatus";

-- The role of every CV a Tailor CV wrote (user_job_states.tailored_cv_id):
-- the CV's latest such row of its own user, and that posting's extraction
-- in job_requirements_cache under the key the tailor reads it by
-- (contentHashForUser): jobContentHash of the posting's title, company and
-- the description the user pasted when there is one, else the posting's
-- content_hash. jobContentHash is SHA-256 of the JSON array of the three
-- fields, each with every JavaScript whitespace run collapsed to one space,
-- trimmed and lowercased; the regex below lists the characters of
-- JavaScript's \s. Only the 13 categories are copied: free text left by
-- older extractions stays null. updated_at is left alone, so no CV moves in
-- a list sorted by it.
WITH latest AS (
  SELECT DISTINCT ON (s."tailored_cv_id")
    s."tailored_cv_id" AS cv_id,
    CASE
      WHEN NULLIF(s."custom_description", '') IS NULL THEN p."content_hash"
      ELSE (
        SELECT encode(sha256(convert_to('[' || string_agg(
            to_json(lower(btrim(regexp_replace(f,
              '[\t\n\v\f\r    -     　﻿]+',
              ' ', 'g'), ' ')))::text,
            ',' ORDER BY i) || ']', 'UTF8')), 'hex')
        FROM unnest(ARRAY[p."title", p."company", s."custom_description"])
          WITH ORDINALITY AS u(f, i)
      )
    END AS job_hash
  FROM "user_content"."user_job_states" AS s
  JOIN "user_content"."job_postings" AS p ON p."id" = s."posting_id"
  JOIN "user_content"."cv_metadata" AS c
    ON c."id" = s."tailored_cv_id" AND c."auth0_user_id" = s."auth0_user_id"
  WHERE s."tailored_cv_id" IS NOT NULL
  ORDER BY s."tailored_cv_id", s."updated_at" DESC, s."id"
)
UPDATE "user_content"."cv_metadata" AS c
SET "role_category" = r."role_category"
FROM latest AS l
JOIN "user_content"."job_requirements_cache" AS r ON r."job_hash" = l.job_hash
WHERE c."id" = l.cv_id
  AND r."role_category" IN (
    'frontend', 'backend', 'fullstack', 'mobile', 'data', 'ml_ai',
    'devops_platform', 'security', 'qa', 'design', 'product',
    'engineering_management', 'other'
  );
