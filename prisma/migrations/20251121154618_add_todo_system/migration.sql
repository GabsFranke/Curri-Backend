-- CreateEnum
CREATE TYPE "user_content"."TodoStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "user_content"."todos" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "todo_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "status" "user_content"."TodoStatus" NOT NULL DEFAULT 'PENDING',
    "owner" TEXT,
    "parent_id" TEXT,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "todos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "todos_session_id_status_idx" ON "user_content"."todos"("session_id", "status");

-- CreateIndex
CREATE INDEX "todos_session_id_owner_idx" ON "user_content"."todos"("session_id", "owner");

-- CreateIndex
CREATE INDEX "todos_session_id_parent_id_idx" ON "user_content"."todos"("session_id", "parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "todos_session_id_todo_id_key" ON "user_content"."todos"("session_id", "todo_id");

-- AddForeignKey
ALTER TABLE "user_content"."todos" ADD CONSTRAINT "todos_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "user_content"."chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
