-- Blog: public posts published through the key-protected blog API, and
-- their images (removed with the post).

-- CreateTable
CREATE TABLE "user_content"."blog_posts" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "body_markdown" TEXT NOT NULL,
    "cover_image_file" TEXT,
    "published_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blog_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."blog_images" (
    "id" TEXT NOT NULL,
    "post_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "alt" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "bytes" INTEGER NOT NULL,

    CONSTRAINT "blog_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "blog_posts_slug_key" ON "user_content"."blog_posts"("slug");

-- CreateIndex
CREATE INDEX "blog_posts_published_at_idx" ON "user_content"."blog_posts"("published_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "blog_images_post_id_file_name_key" ON "user_content"."blog_images"("post_id", "file_name");

-- AddForeignKey
ALTER TABLE "user_content"."blog_images" ADD CONSTRAINT "blog_images_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "user_content"."blog_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

