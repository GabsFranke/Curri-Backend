-- AlterTable
ALTER TABLE "identity_billing"."app_users" ADD COLUMN     "welcome_bonus_granted" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "app_users_welcome_bonus_granted_idx" ON "identity_billing"."app_users"("welcome_bonus_granted");
