-- CreateIndex
CREATE INDEX "chat_history_session_id_timestamp_idx" ON "user_content"."chat_history"("session_id", "timestamp");

-- DropIndex
DROP INDEX "user_content"."chat_history_session_id_idx";

-- CreateIndex
CREATE INDEX "transactions_auth0_user_id_created_at_idx" ON "identity_billing"."transactions"("auth0_user_id", "created_at" DESC);

-- DropIndex
DROP INDEX "identity_billing"."transactions_auth0_user_id_idx";

-- CreateIndex
CREATE INDEX "cv_metadata_auth0_user_id_updated_at_idx" ON "user_content"."cv_metadata"("auth0_user_id", "updated_at" DESC);

-- DropIndex
DROP INDEX "user_content"."cv_metadata_auth0_user_id_idx";
