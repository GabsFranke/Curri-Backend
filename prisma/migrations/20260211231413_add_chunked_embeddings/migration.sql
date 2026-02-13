-- CreateEnum
CREATE TYPE "user_content"."ChunkType" AS ENUM ('TITLE_ROLE', 'DESCRIPTION', 'HIGHLIGHT', 'DEGREE_INST', 'CERT_FULL', 'AWARD_TITLE', 'PUB_TITLE', 'ROLE_ORG', 'CAUSE', 'SKILL_FULL', 'METADATA');

-- CreateTable
CREATE TABLE "user_content"."profile_item_chunks" (
    "id" TEXT NOT NULL,
    "version_id" TEXT NOT NULL,
    "canonical_id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "section_type" "user_content"."SectionType" NOT NULL,
    "chunk_type" "user_content"."ChunkType" NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "chunk_text" TEXT NOT NULL,
    "content_embedding" vector(1024),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_item_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "profile_item_chunks_auth0_user_id_section_type_idx" ON "user_content"."profile_item_chunks"("auth0_user_id", "section_type");

-- CreateIndex
CREATE INDEX "profile_item_chunks_canonical_id_idx" ON "user_content"."profile_item_chunks"("canonical_id");

-- CreateIndex
CREATE INDEX "profile_item_chunks_version_id_idx" ON "user_content"."profile_item_chunks"("version_id");

-- AddForeignKey
ALTER TABLE "user_content"."profile_item_chunks" ADD CONSTRAINT "profile_item_chunks_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "user_content"."profile_item_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
