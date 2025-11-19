-- CreateEnum
CREATE TYPE "user_content"."ProfileItemStatus" AS ENUM ('ACTIVE', 'DRAFT', 'SUPERSEDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "user_content"."CreatorType" AS ENUM ('USER', 'AGENT', 'IMPORT');

-- CreateEnum
CREATE TYPE "user_content"."SectionType" AS ENUM ('ABOUT_ME', 'EXPERIENCE', 'EDUCATION', 'SKILLS', 'SKILLS_SUMMARY', 'CERTIFICATIONS', 'PROJECTS', 'PUBLICATIONS', 'AWARDS', 'VOLUNTEER_EXPERIENCE');

-- CreateTable
CREATE TABLE "user_content"."profile_item_versions" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "canonical_id" TEXT NOT NULL,
    "section_type" "user_content"."SectionType" NOT NULL,
    "version" INTEGER NOT NULL,
    "parent_id" TEXT,
    "status" "user_content"."ProfileItemStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" "user_content"."CreatorType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_approved" BOOLEAN NOT NULL DEFAULT false,
    "user_edited" BOOLEAN NOT NULL DEFAULT false,
    "data" JSONB NOT NULL,

    CONSTRAINT "profile_item_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."profile_item_version_archive" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "canonical_id" TEXT NOT NULL,
    "section_type" "user_content"."SectionType" NOT NULL,
    "version" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "created_by" "user_content"."CreatorType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_item_version_archive_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "profile_item_versions_canonical_id_status_version_idx" ON "user_content"."profile_item_versions"("canonical_id", "status", "version" DESC);

-- CreateIndex
CREATE INDEX "profile_item_versions_auth0_user_id_section_type_status_idx" ON "user_content"."profile_item_versions"("auth0_user_id", "section_type", "status");

-- CreateIndex
CREATE INDEX "profile_item_versions_created_at_idx" ON "user_content"."profile_item_versions"("created_at" DESC);

-- CreateIndex
CREATE INDEX "profile_item_versions_status_created_by_idx" ON "user_content"."profile_item_versions"("status", "created_by");

-- CreateIndex
CREATE UNIQUE INDEX "profile_item_versions_canonical_id_version_key" ON "user_content"."profile_item_versions"("canonical_id", "version");

-- CreateIndex
CREATE INDEX "profile_item_version_archive_canonical_id_idx" ON "user_content"."profile_item_version_archive"("canonical_id");

-- CreateIndex
CREATE INDEX "profile_item_version_archive_auth0_user_id_section_type_idx" ON "user_content"."profile_item_version_archive"("auth0_user_id", "section_type");

-- CreateIndex
CREATE INDEX "profile_item_version_archive_archived_at_idx" ON "user_content"."profile_item_version_archive"("archived_at" DESC);

-- AddForeignKey
ALTER TABLE "user_content"."profile_item_versions" ADD CONSTRAINT "profile_item_versions_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."profile_item_versions" ADD CONSTRAINT "profile_item_versions_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "user_content"."profile_item_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
