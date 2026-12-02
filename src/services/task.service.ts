import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { decodeCursor, encodeCursor } from "../utils/cursor.js";
import { logActivity } from "./activity.service.js";
import type { Prisma, Task } from "../generated/prisma/client.js";
import type {
  CreateTaskInput,
  UpdateTaskInput,
} from "../validators/task.validator.js";

type Db = Prisma.TransactionClient;

const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

const toPublicTask = (t: Task) => ({
  id: t.id,
  title: t.title,
  description: t.description,
  priority: t.priority,
  dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
  projectId: t.projectId,
  completedAt: t.completedAt ? t.completedAt.toISOString() : null,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

async function findOwned(userId: string, id: string) {
  const task = await prisma.task.findFirst({ where: { id, userId } });
  if (!task) throw new AppError(404, "TASK_NOT_FOUND", "Không tìm thấy task");
  return task;
}

// Không cho gắn task vào project của người khác; trả về tên project để ghi vào nhật ký
async function getOwnedProject(userId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true, name: true },
  });
  if (!project)
    throw new AppError(404, "PROJECT_NOT_FOUND", "Không tìm thấy project");
  return project;
}

async function projectNameOf(db: Db, userId: string, projectId: string | null) {
  if (!projectId) return null;
  const project = await db.project.findFirst({
    where: { id: projectId, userId },
    select: { name: true },
  });
  return project?.name ?? null;
}

export const taskService = {
  // Task chưa hoàn thành (không phân trang)
  async list(userId: string) {
    const tasks = await prisma.task.findMany({
      where: { userId, completedAt: null },
      orderBy: { createdAt: "asc" },
    });
    return tasks.map(toPublicTask);
  },

  // Task đã hoàn thành: mới nhất trước, phân trang theo con trỏ
  async listCompleted(
    userId: string,
    opts: {
      limit: number;
      cursor?: string;
      projectId?: string;
      from?: Date;
      to?: Date;
    },
  ) {
    const cur = opts.cursor ? decodeCursor(opts.cursor) : null;

    const rows = await prisma.task.findMany({
      where: {
        userId,
        completedAt: {
          not: null,
          ...(opts.from ? { gte: opts.from } : {}),
          ...(opts.to ? { lt: opts.to } : {}),
        },
        ...(opts.projectId
          ? { projectId: opts.projectId === "inbox" ? null : opts.projectId }
          : {}),
        ...(cur
          ? {
              OR: [
                { completedAt: { lt: cur.at } },
                { completedAt: cur.at, id: { lt: cur.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: opts.limit + 1,
    });

    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const last = page[page.length - 1];
    return {
      tasks: page.map(toPublicTask),
      nextCursor:
        hasMore && last?.completedAt
          ? encodeCursor(last.completedAt, last.id)
          : null,
    };
  },

  async create(userId: string, input: CreateTaskInput) {
    const project = input.projectId
      ? await getOwnedProject(userId, input.projectId)
      : null;

    const task = await prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          userId,
          title: input.title,
          description: input.description,
          priority: input.priority,
          dueDate: input.dueDate ? toDate(input.dueDate) : null,
          projectId: input.projectId ?? null,
        },
      });
      await logActivity(tx, {
        userId,
        action: "ADDED",
        taskId: created.id,
        taskTitle: created.title,
        projectId: created.projectId,
        projectName: project?.name ?? null,
      });
      return created;
    });
    return toPublicTask(task);
  },

  async update(userId: string, id: string, input: UpdateTaskInput) {
    const existing = await findOwned(userId, id);
    if (input.projectId) await getOwnedProject(userId, input.projectId);

    const data: {
      title?: string;
      description?: string;
      priority?: number;
      dueDate?: Date | null;
      projectId?: string | null;
      completedAt?: Date | null;
    } = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = input.description;
    if (input.priority !== undefined) data.priority = input.priority;
    if (input.dueDate !== undefined)
      data.dueDate = input.dueDate ? toDate(input.dueDate) : null;
    if (input.projectId !== undefined) data.projectId = input.projectId;

    // Chỉ ghi sự kiện khi trạng thái hoàn thành THỰC SỰ đổi
    let action: "COMPLETED" | "UNCOMPLETED" | null = null;
    if (input.completed !== undefined) {
      const wasCompleted = existing.completedAt !== null;
      data.completedAt = input.completed
        ? (existing.completedAt ?? new Date())
        : null;
      if (input.completed && !wasCompleted) action = "COMPLETED";
      if (!input.completed && wasCompleted) action = "UNCOMPLETED";
    }

    const task = await prisma.$transaction(async (tx) => {
      const updated = await tx.task.update({ where: { id }, data });
      if (action) {
        await logActivity(tx, {
          userId,
          action,
          taskId: id,
          taskTitle: updated.title,
          projectId: updated.projectId,
          projectName: await projectNameOf(tx, userId, updated.projectId),
        });
      }
      return updated;
    });
    return toPublicTask(task);
  },

  async remove(userId: string, id: string) {
    const task = await findOwned(userId, id);

    await prisma.$transaction(async (tx) => {
      // Ghi nhật ký TRƯỚC khi xóa để còn lấy được tên task và tên project
      await logActivity(tx, {
        userId,
        action: "DELETED",
        taskId: id,
        taskTitle: task.title,
        projectId: task.projectId,
        projectName: await projectNameOf(tx, userId, task.projectId),
      });
      await tx.task.delete({ where: { id } });
    });
  },
};
