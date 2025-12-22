/*
  Warnings:

  - You are about to drop the `workflow_sessions` table. If the table is not empty, all the data it contains will be lost.
  - You are about to drop the `workflow_tasks` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "user_content"."workflow_sessions" DROP CONSTRAINT "workflow_sessions_chat_session_id_fkey";

-- DropForeignKey
ALTER TABLE "user_content"."workflow_tasks" DROP CONSTRAINT "workflow_tasks_workflow_session_id_fkey";

-- DropTable
DROP TABLE "user_content"."workflow_sessions";

-- DropTable
DROP TABLE "user_content"."workflow_tasks";

-- DropEnum
DROP TYPE "user_content"."WorkflowSessionStatus";

-- DropEnum
DROP TYPE "user_content"."WorkflowTaskStatus";

-- DropEnum
DROP TYPE "user_content"."WorkflowTaskTier";
