-- CreateTable
CREATE TABLE "user_content"."jobs_free_match_claims" (
    "auth0_user_id" TEXT NOT NULL,
    "claimed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "jobs_free_match_claims_pkey" PRIMARY KEY ("auth0_user_id")
);
