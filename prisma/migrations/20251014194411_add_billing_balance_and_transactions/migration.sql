-- CreateEnum
CREATE TYPE "identity_billing"."TransactionType" AS ENUM ('PURCHASE', 'DEDUCTION', 'REFUND', 'SUBSCRIPTION_CREDIT', 'ADJUSTMENT');

-- AlterTable
ALTER TABLE "identity_billing"."app_users" ADD COLUMN     "balance_usd_cents" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "identity_billing"."transactions" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "type" "identity_billing"."TransactionType" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "balance_after_cents" INTEGER NOT NULL,
    "description" TEXT,
    "metadata" JSONB,
    "paddle_transaction_id" TEXT,
    "paddle_subscription_id" TEXT,
    "agent_task_id" TEXT,
    "session_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "transactions_paddle_transaction_id_key" ON "identity_billing"."transactions"("paddle_transaction_id");

-- CreateIndex
CREATE INDEX "transactions_auth0_user_id_idx" ON "identity_billing"."transactions"("auth0_user_id");

-- CreateIndex
CREATE INDEX "transactions_created_at_idx" ON "identity_billing"."transactions"("created_at");

-- AddForeignKey
ALTER TABLE "identity_billing"."transactions" ADD CONSTRAINT "transactions_auth0_user_id_fkey" FOREIGN KEY ("auth0_user_id") REFERENCES "identity_billing"."app_users"("auth0_user_id") ON DELETE CASCADE ON UPDATE CASCADE;
