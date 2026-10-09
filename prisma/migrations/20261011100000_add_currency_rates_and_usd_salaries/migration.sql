-- AlterTable
ALTER TABLE "user_content"."job_postings" ADD COLUMN     "salary_max_usd" INTEGER,
ADD COLUMN     "salary_min_usd" INTEGER;

-- CreateTable
CREATE TABLE "user_content"."currency_rates" (
    "code" TEXT NOT NULL,
    "usd_per_unit" DOUBLE PRECISION NOT NULL,
    "source_updated_at" TIMESTAMPTZ(3),
    "fetched_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "currency_rates_pkey" PRIMARY KEY ("code")
);

-- Backfill: postings already in USD keep their values; the others are
-- converted once the first exchange rates are fetched.
UPDATE "user_content"."job_postings"
SET "salary_min_usd" = "salary_min",
    "salary_max_usd" = "salary_max"
WHERE upper(btrim("salary_currency")) = 'USD';
