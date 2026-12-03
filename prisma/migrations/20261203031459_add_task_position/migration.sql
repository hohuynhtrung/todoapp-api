-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "tasks_user_id_projectId_position_idx" ON "tasks"("user_id", "projectId", "position");
