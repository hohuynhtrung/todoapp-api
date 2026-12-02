-- CreateEnum
CREATE TYPE "ActivityAction" AS ENUM ('ADDED', 'COMPLETED', 'UNCOMPLETED', 'DELETED');

-- CreateTable
CREATE TABLE "activity_events" (
    "id" TEXT NOT NULL,
    "action" "ActivityAction" NOT NULL,
    "task_id" TEXT,
    "task_title" TEXT NOT NULL,
    "project_id" TEXT,
    "project_name" TEXT,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "user_id" TEXT NOT NULL,

    CONSTRAINT "activity_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "activity_events_user_id_occurred_at_id_idx" ON "activity_events"("user_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "activity_events_user_id_project_id_idx" ON "activity_events"("user_id", "project_id");

-- AddForeignKey
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
