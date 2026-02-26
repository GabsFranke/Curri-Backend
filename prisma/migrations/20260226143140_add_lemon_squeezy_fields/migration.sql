/*
  Warnings:

  - The primary key for the `subscriptions` table will be changed. If it partially fails, the table could be left without primary key constraint.
  - A unique constraint covering the columns `[paddle_subscription_id]` on the table `subscriptions` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[lemon_squeezy_subscription_id]` on the table `subscriptions` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[lemon_squeezy_order_id]` on the table `transactions` will be added. If there are existing duplicate values, this will fail.
  - The required column `id` was added to the `subscriptions` table with a prisma-level default value. This is not possible if the table is not empty. Please add this column as optional, then populate it before making it required.

*/
-- AlterEnum
ALTER TYPE "identity_billing"."ProcessedEventStatus" ADD VALUE 'PENDING';

-- AlterTable
ALTER TABLE "identity_billing"."subscriptions" DROP CONSTRAINT "subscriptions_pkey",
ADD COLUMN     "id" TEXT NOT NULL,
ADD COLUMN     "lemon_squeezy_plan_id" TEXT,
ADD COLUMN     "lemon_squeezy_subscription_id" TEXT,
ADD COLUMN     "payment_provider" TEXT NOT NULL DEFAULT 'paddle',
ALTER COLUMN "paddle_subscription_id" DROP NOT NULL,
ALTER COLUMN "paddle_plan_id" DROP NOT NULL,
ADD CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "identity_billing"."transactions" ADD COLUMN     "lemon_squeezy_order_id" TEXT,
ADD COLUMN     "lemon_squeezy_subscription_id" TEXT;

-- CreateTable
CREATE TABLE "identity_billing"."processed_lemon_squeezy_events" (
    "event_id" TEXT NOT NULL,
    "status" "identity_billing"."ProcessedEventStatus" NOT NULL,
    "error_message" TEXT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMP(3),

    CONSTRAINT "processed_lemon_squeezy_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_paddle_subscription_id_key" ON "identity_billing"."subscriptions"("paddle_subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_lemon_squeezy_subscription_id_key" ON "identity_billing"."subscriptions"("lemon_squeezy_subscription_id");

-- CreateIndex
CREATE UNIQUE INDEX "transactions_lemon_squeezy_order_id_key" ON "identity_billing"."transactions"("lemon_squeezy_order_id");
