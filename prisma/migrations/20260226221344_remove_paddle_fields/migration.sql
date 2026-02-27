/*
  Warnings:

  - You are about to drop the column `paddle_customer_id` on the `app_users` table. All the data in the column will be lost.
  - You are about to drop the column `lemon_squeezy_plan_id` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `lemon_squeezy_subscription_id` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `paddle_plan_id` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `paddle_subscription_id` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `payment_provider` on the `subscriptions` table. All the data in the column will be lost.
  - You are about to drop the column `lemon_squeezy_order_id` on the `transactions` table. All the data in the column will be lost.
  - You are about to drop the column `lemon_squeezy_subscription_id` on the `transactions` table. All the data in the column will be lost.
  - You are about to drop the column `paddle_subscription_id` on the `transactions` table. All the data in the column will be lost.
  - You are about to drop the column `paddle_transaction_id` on the `transactions` table. All the data in the column will be lost.
  - You are about to drop the `processed_lemon_squeezy_events` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `processed_paddle_events` table. If the table is not empty, all the data it contains will be lost.
  - A unique constraint covering the columns `[subscription_id]` on the table `subscriptions` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[order_id]` on the table `transactions` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "identity_billing"."app_users_paddle_customer_id_key";

-- DropIndex
DROP INDEX "identity_billing"."subscriptions_lemon_squeezy_subscription_id_key";

-- DropIndex
DROP INDEX "identity_billing"."subscriptions_paddle_subscription_id_key";

-- DropIndex
DROP INDEX "identity_billing"."transactions_lemon_squeezy_order_id_key";

-- DropIndex
DROP INDEX "identity_billing"."transactions_paddle_transaction_id_key";

-- AlterTable
ALTER TABLE "identity_billing"."app_users" DROP COLUMN "paddle_customer_id";

-- AlterTable
ALTER TABLE "identity_billing"."subscriptions" DROP COLUMN "lemon_squeezy_plan_id",
DROP COLUMN "lemon_squeezy_subscription_id",
DROP COLUMN "paddle_plan_id",
DROP COLUMN "paddle_subscription_id",
DROP COLUMN "payment_provider",
ADD COLUMN     "plan_id" TEXT,
ADD COLUMN     "subscription_id" TEXT;

-- AlterTable
ALTER TABLE "identity_billing"."transactions" DROP COLUMN "lemon_squeezy_order_id",
DROP COLUMN "lemon_squeezy_subscription_id",
DROP COLUMN "paddle_subscription_id",
DROP COLUMN "paddle_transaction_id",
ADD COLUMN     "order_id" TEXT,
ADD COLUMN     "subscription_id" TEXT;

-- DropTable
DROP TABLE "identity_billing"."processed_lemon_squeezy_events";

-- DropTable
DROP TABLE "identity_billing"."processed_paddle_events";

-- CreateTable
CREATE TABLE "identity_billing"."processed_events" (
    "event_id" TEXT NOT NULL,
    "status" "identity_billing"."ProcessedEventStatus" NOT NULL,
    "error_message" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_subscription_id_key" ON "identity_billing"."subscriptions"("subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_order_id_key" ON "identity_billing"."transactions"("order_id");
