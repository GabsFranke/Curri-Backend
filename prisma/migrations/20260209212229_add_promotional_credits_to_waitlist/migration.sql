-- AlterEnum
ALTER TYPE "identity_billing"."TransactionType" ADD VALUE 'PROMOTIONAL_CREDIT';

-- DropIndex
DROP INDEX "user_content"."profile_item_versions_embedding_idx";

-- AlterTable
ALTER TABLE "identity_billing"."waitlist_entries" ADD COLUMN     "promotional_credit_cents" INTEGER NOT NULL DEFAULT 500,
ADD COLUMN     "promotional_credit_granted" BOOLEAN NOT NULL DEFAULT false;
