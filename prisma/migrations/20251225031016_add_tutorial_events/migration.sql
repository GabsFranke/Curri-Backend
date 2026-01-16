-- CreateEnum
CREATE TYPE "user_content"."TutorialEventType" AS ENUM ('STEP_STARTED', 'STEP_COMPLETED', 'STEP_SKIPPED', 'TUTORIAL_COMPLETED', 'TUTORIAL_SKIPPED');

-- CreateTable
CREATE TABLE "user_content"."tutorial_events" (
    "id" TEXT NOT NULL,
    "auth0_user_id" TEXT NOT NULL,
    "event_type" "user_content"."TutorialEventType" NOT NULL,
    "step" TEXT NOT NULL,
    "metadata" JSONB,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tutorial_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tutorial_events_auth0_user_id_idx" ON "user_content"."tutorial_events"("auth0_user_id");

-- CreateIndex
CREATE INDEX "tutorial_events_auth0_user_id_event_type_idx" ON "user_content"."tutorial_events"("auth0_user_id", "event_type");

-- CreateIndex
CREATE INDEX "tutorial_events_timestamp_idx" ON "user_content"."tutorial_events"("timestamp" DESC);
