-- AlterTable
ALTER TABLE "identity_billing"."app_users" ADD COLUMN     "purchased_balance_usd_cents" DECIMAL(10,4) NOT NULL DEFAULT 0,
ADD COLUMN     "subscription_balance_usd_cents" DECIMAL(10,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "identity_billing"."subscriptions" ADD COLUMN     "current_period_credits_cents" DECIMAL(10,4) NOT NULL DEFAULT 0;

-- Data Migration: Move existing balance to purchased_balance (to preserve user credits)
UPDATE "identity_billing"."app_users"
SET "purchased_balance_usd_cents" = "balance_usd_cents"
WHERE "balance_usd_cents" > 0;

-- Comment: We're treating all existing balance as purchased to be safe.
-- In production, you might want to analyze transaction history to split properly.
