-- AlterTable
ALTER TABLE "user_content"."currency_rates" ADD COLUMN     "pending_since" TIMESTAMPTZ(3),
ADD COLUMN     "pending_usd_per_unit" DOUBLE PRECISION;

