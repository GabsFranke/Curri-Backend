-- CreateTable
CREATE TABLE "user_content"."saved_job_searches" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "queries" JSONB NOT NULL,
    "filters" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_job_searches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "saved_job_searches_auth0_user_id_name_key" ON "user_content"."saved_job_searches"("auth0_user_id", "name");
