-- The blog agent's report on each post it published, kept with the post so
-- later runs can read which threads and sources earlier ones used.

-- AlterTable
ALTER TABLE "user_content"."blog_posts" ADD COLUMN     "report_markdown" TEXT,
ADD COLUMN     "reported_at" TIMESTAMP(3);
