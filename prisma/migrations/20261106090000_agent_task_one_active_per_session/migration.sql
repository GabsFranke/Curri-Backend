-- One active run per chat: two tabs or devices could start two runs on one
-- LangGraph thread and corrupt it.

-- Production may already hold several active rows for a session. Keep the
-- newest and mark the others interrupted, or the index below fails the deploy.
UPDATE "user_content"."agent_tasks"
SET "status" = 'interrupted', "updatedAt" = CURRENT_TIMESTAMP
WHERE "status" IN ('pending', 'running')
  AND "id" NOT IN (
    SELECT DISTINCT ON ("session_id") "id"
    FROM "user_content"."agent_tasks"
    WHERE "status" IN ('pending', 'running')
    ORDER BY "session_id", "createdAt" DESC, "id" DESC
  );

-- Hand-written partial unique index (invisible to the Prisma differ).
CREATE UNIQUE INDEX "agent_tasks_one_active_per_session_idx"
  ON "user_content"."agent_tasks" ("session_id") WHERE "status" IN ('pending', 'running');
