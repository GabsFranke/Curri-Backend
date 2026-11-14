-- A post's language and, for a translation, its English original. A slug is unique per language.
ALTER TABLE "user_content"."blog_posts" ADD COLUMN "language" TEXT NOT NULL DEFAULT 'en';
ALTER TABLE "user_content"."blog_posts" ADD COLUMN "original_id" TEXT;

DROP INDEX "user_content"."blog_posts_slug_key";
CREATE UNIQUE INDEX "blog_posts_slug_language_key" ON "user_content"."blog_posts"("slug", "language");
CREATE INDEX "blog_posts_language_published_at_idx" ON "user_content"."blog_posts"("language", "published_at" DESC);

ALTER TABLE "user_content"."blog_posts" ADD CONSTRAINT "blog_posts_original_id_fkey" FOREIGN KEY ("original_id") REFERENCES "user_content"."blog_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
