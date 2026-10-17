-- CreateTable
CREATE TABLE "user_content"."job_search_runs" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "queries" JSONB NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "refresh" BOOLEAN NOT NULL DEFAULT false,
    "auto_free_match" BOOLEAN NOT NULL DEFAULT false,
    "free_match_outcome" JSONB,
    "provider_calls" INTEGER NOT NULL DEFAULT 0,
    "postings_found" INTEGER NOT NULL DEFAULT 0,
    "new_postings" INTEGER NOT NULL DEFAULT 0,
    "failures" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "lease_expires_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_search_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."job_match_runs" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "posting_ids" TEXT[],
    "total" INTEGER NOT NULL,
    "scored" INTEGER NOT NULL DEFAULT 0,
    "skipped" JSONB NOT NULL DEFAULT '[]',
    "free" BOOLEAN NOT NULL DEFAULT false,
    "usage" JSONB NOT NULL DEFAULT '[]',
    "cached_jobs" INTEGER NOT NULL DEFAULT 0,
    "cost_cents" DECIMAL(10,4),
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "charged_at" TIMESTAMP(3),
    "charge_error" TEXT,
    "error" TEXT,
    "lease_expires_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_match_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_search_runs_auth0_user_id_created_at_idx" ON "user_content"."job_search_runs"("auth0_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "job_match_runs_auth0_user_id_created_at_idx" ON "user_content"."job_match_runs"("auth0_user_id", "created_at" DESC);

-- Hand-written partial unique indexes (invisible to the Prisma differ): at most one
-- queued or running run per user, enforced across instances. A violation surfaces as P2002.
CREATE UNIQUE INDEX "job_search_runs_one_active_per_user"
  ON "user_content"."job_search_runs" ("auth0_user_id") WHERE "status" IN ('queued', 'running');

CREATE UNIQUE INDEX "job_match_runs_one_active_per_user"
  ON "user_content"."job_match_runs" ("auth0_user_id") WHERE "status" IN ('queued', 'running');
