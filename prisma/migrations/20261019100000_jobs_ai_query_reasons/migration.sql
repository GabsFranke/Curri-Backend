-- The reason AI gave for each AI query of the search draft, keyed by
-- queryKey(): server-owned, written by suggest and build, dropped with its
-- query.
ALTER TABLE "user_content"."jobs_user_settings" ADD COLUMN "ai_query_reasons" JSONB NOT NULL DEFAULT '{}';
