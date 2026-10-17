-- Jobs scoring v3, phase 1: profile readings, the phrase embedding cache and
-- the shadow score columns. Behind JOBS_SCORING_V3; nothing reads these for
-- display or billing yet.

-- AlterTable: the shadow v3 score, written with today's score.
ALTER TABLE "user_content"."user_job_states" ADD COLUMN     "match_v3_overall" INTEGER,
ADD COLUMN     "match_v3_reading_id" TEXT,
ADD COLUMN     "match_v3_score" JSONB,
ADD COLUMN     "match_v3_scored_at" TIMESTAMP(3);

-- CreateTable: one row per reading of a user's profile. The unique key on
-- (user, fingerprint, prompt version) is also the claim: a second instance
-- inserting the same key gets nothing (ON CONFLICT DO NOTHING).
CREATE TABLE "user_content"."profile_readings" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "prompt_version" INTEGER NOT NULL,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reading" JSONB,
    "error" TEXT,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "profile_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable: the embedded skills, industries and narrative of a reading.
CREATE TABLE "user_content"."profile_reading_items" (
    "id" TEXT NOT NULL,
    "reading_id" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "evidence" TEXT,
    "embedding" vector(1024) NOT NULL,

    CONSTRAINT "profile_reading_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable: global phrase embedding cache (no user data).
CREATE TABLE "user_content"."phrase_embeddings" (
    "phrase" TEXT NOT NULL,
    "input_type" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "embedding" vector(1024) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phrase_embeddings_pkey" PRIMARY KEY ("phrase","input_type","model")
);

-- CreateIndex
CREATE INDEX "profile_readings_auth0_user_id_created_at_idx" ON "user_content"."profile_readings"("auth0_user_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "profile_readings_auth0_user_id_fingerprint_prompt_version_key" ON "user_content"."profile_readings"("auth0_user_id", "fingerprint", "prompt_version");

-- CreateIndex
CREATE UNIQUE INDEX "profile_reading_items_reading_id_idx_key" ON "user_content"."profile_reading_items"("reading_id", "idx");

-- AddForeignKey
ALTER TABLE "user_content"."profile_readings" ADD CONSTRAINT "profile_readings_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_reading_items" ADD CONSTRAINT "profile_reading_items_reading_id_fkey" FOREIGN KEY ("reading_id") REFERENCES "user_content"."profile_readings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
