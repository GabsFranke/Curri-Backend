-- CreateTable
CREATE TABLE "user_content"."saved_jobs" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "external_job_id" TEXT NOT NULL,
    "job_snapshot" JSONB NOT NULL,
    "saved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "saved_jobs_auth0_user_id_source_external_job_id_key" ON "user_content"."saved_jobs"("auth0_user_id", "source", "external_job_id");
