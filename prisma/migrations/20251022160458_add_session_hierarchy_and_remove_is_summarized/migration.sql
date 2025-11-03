/*
  Warnings:

  - You are about to drop the column `is_summarized` on the `chat_history` table. All the data in the column will be lost.

*/
-- DropIndex
DROP INDEX "user_content"."chat_history_session_id_is_summarized_idx";

-- AlterTable
ALTER TABLE "user_content"."chat_history" DROP COLUMN "is_summarized";

-- AlterTable
ALTER TABLE "user_content"."chat_sessions" ADD COLUMN     "parent_session_id" TEXT,
ADD COLUMN     "summarized_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "chat_sessions_parent_session_id_idx" ON "user_content"."chat_sessions"("parent_session_id");

-- AddForeignKey
ALTER TABLE "user_content"."chat_sessions" ADD CONSTRAINT "chat_sessions_parent_session_id_fkey" FOREIGN KEY ("parent_session_id") REFERENCES "user_content"."chat_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
