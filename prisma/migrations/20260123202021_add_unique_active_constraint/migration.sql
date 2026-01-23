-- Add partial unique index to enforce single ACTIVE version per canonical_id
-- This prevents race conditions and ensures data integrity at the database level
CREATE UNIQUE INDEX "unique_active_per_canonical" 
ON "user_content"."profile_item_versions" ("canonical_id", "status") 
WHERE "status" = 'ACTIVE';
