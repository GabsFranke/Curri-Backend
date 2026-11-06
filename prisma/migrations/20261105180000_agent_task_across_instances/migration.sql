-- Chat runs across instances: the lease and the stream ticket live on the
-- task row, and events go to a short-lived shared log.

-- AlterTable
ALTER TABLE "user_content"."agent_tasks"
  ADD COLUMN "lease_expires_at" TIMESTAMP(3),
  ADD COLUMN "stream_ticket_hash" TEXT,
  ADD COLUMN "stream_ticket_expires_at" TIMESTAMP(3);

-- Hand-written partial index (invisible to the Prisma differ): the sweeper's
-- scan for active rows with a lapsed lease, and the owner's lease renewal.
CREATE INDEX "agent_tasks_active_lease_idx"
  ON "user_content"."agent_tasks" ("lease_expires_at") WHERE "status" IN ('pending', 'running');

-- CreateTable. UNLOGGED: the events are useless after a crash, since the runs
-- died with it. No foreign key, so one deleted task cannot fail a shared
-- multi-row insert.
CREATE UNLOGGED TABLE "user_content"."agent_task_events" (
    "task_id" TEXT NOT NULL,
    "first_seq" INTEGER NOT NULL,
    "last_seq" INTEGER NOT NULL,
    "events" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_task_events_pkey" PRIMARY KEY ("task_id","first_seq")
);
