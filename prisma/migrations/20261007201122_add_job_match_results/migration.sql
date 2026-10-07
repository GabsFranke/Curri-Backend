-- CreateTable
CREATE TABLE "user_content"."job_match_results" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "external_job_id" TEXT NOT NULL,
    "job_hash" TEXT NOT NULL,
    "overall" INTEGER NOT NULL,
    "score" JSONB NOT NULL,
    "fit_insight" TEXT NOT NULL,
    "scored_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_match_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_match_results_auth0_user_id_source_external_job_id_key" ON "user_content"."job_match_results"("auth0_user_id", "source", "external_job_id");
