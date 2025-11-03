/*
  Warnings:

  - You are about to alter the column `balance_usd_cents` on the `app_users` table. The data in that column could be lost. The data in that column will be cast from `Integer` to `Decimal(10,4)`.
  - You are about to alter the column `amount_cents` on the `transactions` table. The data in that column could be lost. The data in that column will be cast from `Integer` to `Decimal(10,4)`.
  - You are about to alter the column `balance_after_cents` on the `transactions` table. The data in that column could be lost. The data in that column will be cast from `Integer` to `Decimal(10,4)`.

*/
-- AlterTable
ALTER TABLE "identity_billing"."app_users" ALTER COLUMN "balance_usd_cents" SET DEFAULT 0,
ALTER COLUMN "balance_usd_cents" SET DATA TYPE DECIMAL(10,4);

-- AlterTable
ALTER TABLE "identity_billing"."transactions" ALTER COLUMN "amount_cents" SET DATA TYPE DECIMAL(10,4),
ALTER COLUMN "balance_after_cents" SET DATA TYPE DECIMAL(10,4);
