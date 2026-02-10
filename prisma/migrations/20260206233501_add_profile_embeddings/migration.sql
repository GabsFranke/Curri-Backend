-- AlterTable
ALTER TABLE "user_content"."profile_item_versions" ADD COLUMN     "content_embedding" vector(1024);

-- CreateIndex
-- Create ivfflat index for efficient similarity search using cosine distance
-- lists = 100 is a good starting point for ~100k rows (tune based on data volume)
CREATE INDEX "profile_item_versions_embedding_idx" 
ON "user_content"."profile_item_versions" 
USING ivfflat (content_embedding vector_cosine_ops)
WITH (lists = 100);
