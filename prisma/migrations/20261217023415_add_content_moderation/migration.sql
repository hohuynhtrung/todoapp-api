-- CreateEnum
CREATE TYPE "ContentKind" AS ENUM ('TASK', 'PROJECT');

-- CreateTable
CREATE TABLE "content_moderations" (
    "id" TEXT NOT NULL,
    "kind" "ContentKind" NOT NULL,
    "task_id" TEXT,
    "project_id" TEXT,
    "owner_id" TEXT NOT NULL,
    "original_title" TEXT NOT NULL,
    "original_description" TEXT NOT NULL DEFAULT '',
    "reason" TEXT NOT NULL,
    "moderator_id" TEXT NOT NULL,
    "moderator_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restored_at" TIMESTAMP(3),

    CONSTRAINT "content_moderations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "content_moderations_task_id_idx" ON "content_moderations"("task_id");

-- CreateIndex
CREATE INDEX "content_moderations_project_id_idx" ON "content_moderations"("project_id");

-- CreateIndex
CREATE INDEX "content_moderations_owner_id_idx" ON "content_moderations"("owner_id");

-- AddForeignKey
ALTER TABLE "content_moderations" ADD CONSTRAINT "content_moderations_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_moderations" ADD CONSTRAINT "content_moderations_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;
