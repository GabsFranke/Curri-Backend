-- Drop the index first
DROP INDEX IF EXISTS "user_content"."profile_item_versions_embedding_idx";

-- Drop the column
ALTER TABLE "user_content"."profile_item_versions" DROP COLUMN IF EXISTS "content_embedding";
