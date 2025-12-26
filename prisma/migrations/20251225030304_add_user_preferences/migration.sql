-- AlterTable
ALTER TABLE "identity_billing"."app_users" ADD COLUMN     "preferences" JSONB DEFAULT '{}';
