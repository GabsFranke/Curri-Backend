-- CreateIndex
CREATE INDEX "chat_history_session_id_is_summarized_idx" ON "user_content"."chat_history"("session_id", "is_summarized");
