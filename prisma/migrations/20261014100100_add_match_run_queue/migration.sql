-- AlterTable: match runs become a FIFO queue per user and lane.
ALTER TABLE "user_content"."job_match_runs" ADD COLUMN     "estimated_cost_cents" DECIMAL(10,4),
ADD COLUMN     "lane" TEXT NOT NULL DEFAULT 'bulk',
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'manual',
ADD COLUMN     "queue_seq" SERIAL NOT NULL,
ADD COLUMN     "search_run_id" TEXT,
ADD COLUMN     "selection" JSONB;

-- Paid runs still active from the previous release keep a NULL
-- estimated_cost_cents, so they reserve nothing until they end. Accepted as
-- a deploy transient: the previous release allowed one active run per user
-- and checked its estimate against the balance when it started.

-- Backfill (before the unique index): runs started by the automatic free
-- match of a search run.
UPDATE "user_content"."job_match_runs" AS m
   SET origin = 'auto', search_run_id = s.id
  FROM "user_content"."job_search_runs" AS s
 WHERE s.free_match_outcome ->> 'matchRunId' = m.id;

-- CreateIndex
CREATE INDEX "job_match_runs_auth0_user_id_status_lane_queue_seq_idx" ON "user_content"."job_match_runs"("auth0_user_id", "status", "lane", "queue_seq");

-- CreateIndex
CREATE UNIQUE INDEX "job_match_runs_search_run_id_free_key" ON "user_content"."job_match_runs"("search_run_id", "free");

-- Hand-written partial indexes (invisible to the Prisma differ). Any number of
-- queued runs per user; at most one running run per user and lane, enforced
-- across instances (a violating claim surfaces as P2002 and changes nothing).
DROP INDEX "user_content"."job_match_runs_one_active_per_user";

CREATE UNIQUE INDEX "job_match_runs_one_running_per_lane"
  ON "user_content"."job_match_runs" ("auth0_user_id", "lane") WHERE "status" = 'running';

-- The queue sweeper's scan: lapsed running leases and old queued heads.
CREATE INDEX "job_match_runs_active_idx"
  ON "user_content"."job_match_runs" ("status", "lease_expires_at") WHERE "status" IN ('queued', 'running');
