-- CreateEnum
CREATE TYPE "user_content"."WorkflowSessionStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'ABANDONED', 'FAILED');

-- CreateEnum
CREATE TYPE "user_content"."WorkflowTaskStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'FAILED', 'CANCELLED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "user_content"."WorkflowTaskTier" AS ENUM ('SUPERVISOR', 'COORDINATOR', 'SPECIALIST');

-- CreateTable
CREATE TABLE "user_content"."workflow_sessions" (
    "id" TEXT NOT NULL,
    "chat_session_id" TEXT NOT NULL,
    "status" "user_content"."WorkflowSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "workflow_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_content"."workflow_tasks" (
    "id" TEXT NOT NULL,
    "workflow_session_id" TEXT NOT NULL,
    "task_index" INTEGER NOT NULL,
    "task_id" TEXT NOT NULL,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "tier" "user_content"."WorkflowTaskTier" NOT NULL,
    "agent" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "user_content"."WorkflowTaskStatus" NOT NULL DEFAULT 'PENDING',
    "result" JSONB,
    "goal" TEXT,
    "context" TEXT,
    "constraints" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workflow_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "workflow_sessions_chat_session_id_idx" ON "user_content"."workflow_sessions"("chat_session_id");

-- CreateIndex (Partial unique index - only one ACTIVE workflow per session)
CREATE UNIQUE INDEX "unique_active_workflow_per_session" ON "user_content"."workflow_sessions"("chat_session_id") WHERE "status" = 'ACTIVE';

-- CreateIndex
CREATE INDEX "workflow_tasks_workflow_session_id_idx" ON "user_content"."workflow_tasks"("workflow_session_id");

-- CreateIndex
CREATE INDEX "workflow_tasks_status_idx" ON "user_content"."workflow_tasks"("status");

-- CreateIndex
CREATE INDEX "workflow_tasks_agent_idx" ON "user_content"."workflow_tasks"("agent");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_tasks_workflow_session_id_task_id_key" ON "user_content"."workflow_tasks"("workflow_session_id", "task_id");

-- AddForeignKey
ALTER TABLE "user_content"."workflow_sessions" ADD CONSTRAINT "workflow_sessions_chat_session_id_fkey" FOREIGN KEY ("chat_session_id") REFERENCES "user_content"."chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_content"."workflow_tasks" ADD CONSTRAINT "workflow_tasks_workflow_session_id_fkey" FOREIGN KEY ("workflow_session_id") REFERENCES "user_content"."workflow_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
