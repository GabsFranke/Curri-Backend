-- CreateEnum
CREATE TYPE "identity_billing"."WaitlistStatus" AS ENUM ('PENDING', 'APPROVED', 'SIGNED_UP', 'REJECTED');

-- CreateTable
CREATE TABLE "identity_billing"."waitlist_entries" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "status" "identity_billing"."WaitlistStatus" NOT NULL DEFAULT 'PENDING',
    "invite_token" TEXT,
    "invited_at" TIMESTAMP(3),
    "signed_up_at" TIMESTAMP(3),
    "auth0_user_id" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "waitlist_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entries_email_key" ON "identity_billing"."waitlist_entries"("email");

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entries_invite_token_key" ON "identity_billing"."waitlist_entries"("invite_token");

-- CreateIndex
CREATE UNIQUE INDEX "waitlist_entries_auth0_user_id_key" ON "identity_billing"."waitlist_entries"("auth0_user_id");

-- CreateIndex
CREATE INDEX "waitlist_entries_status_idx" ON "identity_billing"."waitlist_entries"("status");

-- CreateIndex
CREATE INDEX "waitlist_entries_email_idx" ON "identity_billing"."waitlist_entries"("email");
