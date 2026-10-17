-- CreateTable
CREATE TABLE "user_content"."user_job_states" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "posting_id" TEXT NOT NULL,
    "first_found_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_found_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_run_id" TEXT,
    "relevance_rank" INTEGER,
    "seen_at" TIMESTAMP(3),
    "saved_at" TIMESTAMP(3),
    "hidden_at" TIMESTAMP(3),
    "applied_at" TIMESTAMP(3),
    "tailored_cv_id" TEXT,
    "tailor_started_at" TIMESTAMP(3),
    "match_overall" INTEGER,
    "match_tier" TEXT,
    "match_score" JSONB,
    "match_scored_at" TIMESTAMP(3),
    "match_profile_fingerprint" TEXT,
    "match_content_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_job_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_job_states_auth0_user_id_first_found_at_idx" ON "user_content"."user_job_states"("auth0_user_id", "first_found_at" DESC);

-- CreateIndex
CREATE INDEX "user_job_states_auth0_user_id_last_found_at_relevance_rank_idx" ON "user_content"."user_job_states"("auth0_user_id", "last_found_at" DESC, "relevance_rank");

-- CreateIndex
CREATE INDEX "user_job_states_auth0_user_id_match_overall_idx" ON "user_content"."user_job_states"("auth0_user_id", "match_overall" DESC);

-- CreateIndex
CREATE INDEX "user_job_states_posting_id_idx" ON "user_content"."user_job_states"("posting_id");

-- CreateIndex
CREATE UNIQUE INDEX "user_job_states_auth0_user_id_posting_id_key" ON "user_content"."user_job_states"("auth0_user_id", "posting_id");

-- AddForeignKey
ALTER TABLE "user_content"."user_job_states" ADD CONSTRAINT "user_job_states_posting_id_fkey" FOREIGN KEY ("posting_id") REFERENCES "user_content"."job_postings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

