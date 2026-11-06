-- AlterTable
ALTER TABLE "user_content"."templates" ADD COLUMN     "preview_pages" JSONB;

-- CreateIndex
CREATE INDEX "template_style_relations_style_id_idx" ON "user_content"."template_style_relations"("style_id");

-- CreateIndex
CREATE INDEX "templates_auth0_user_id_idx" ON "user_content"."templates"("auth0_user_id");

-- CreateIndex
CREATE INDEX "templates_is_public_created_at_idx" ON "user_content"."templates"("is_public", "created_at");
