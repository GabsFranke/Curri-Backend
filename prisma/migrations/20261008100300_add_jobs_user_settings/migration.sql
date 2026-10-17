-- CreateTable
CREATE TABLE "user_content"."jobs_user_settings" (
    "auth0_user_id" TEXT NOT NULL,
    "draft_queries" JSONB NOT NULL DEFAULT '[]',
    "draft_filters" JSONB NOT NULL DEFAULT '{}',
    "draft_sort" TEXT NOT NULL DEFAULT 'found',
    "ai_query_keys" JSONB NOT NULL DEFAULT '[]',
    "suggest_started_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "jobs_user_settings_pkey" PRIMARY KEY ("auth0_user_id")
);

