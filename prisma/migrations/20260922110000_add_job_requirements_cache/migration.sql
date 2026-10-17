-- CreateTable
CREATE TABLE "user_content"."job_requirements_cache" (
    "id" TEXT NOT NULL,
    "job_hash" TEXT NOT NULL,
    "must_have_skills" TEXT[],
    "nice_to_have_skills" TEXT[],
    "min_years_experience" INTEGER NOT NULL DEFAULT 0,
    "seniority_level" TEXT NOT NULL,
    "domain" TEXT NOT NULL DEFAULT '',
    "role_category" TEXT NOT NULL DEFAULT '',
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "extracted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model_used" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_requirements_cache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "job_requirements_cache_job_hash_key" ON "user_content"."job_requirements_cache"("job_hash");

-- CreateIndex
CREATE INDEX "job_requirements_cache_job_hash_idx" ON "user_content"."job_requirements_cache"("job_hash");
