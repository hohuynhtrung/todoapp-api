import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { Task } from "../generated/prisma/client.js";
import type {
  CreateTaskInput,
  UpdateTaskInput,
} from "../validators/task.validator.js";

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

const encodeCursor = (t: Task) =>
  Buffer.from(
    JSON.stringify({ at: t.completedAt!.toISOString(), id: t.id }),
  ).toString("base64url");

function decodeCursor(cursor: string): { at: Date; id: string } {
  try {
    const raw = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as {
      at?: string;
      id?: string;
    };
    const at = new Date(raw.at ?? "");
    if (Number.isNaN(at.getTime()) || !raw.id) throw new Error("bad cursor");
    return { at, id: raw.id };
  } catch {
    throw new AppError(400, "INVALID_CURSOR", "Cursor không hợp lệ");
  }
}

async function findOwned(userId: string, id: string) {
  const task = await prisma.task.findFirst({ where: { id, userId } });
  if (!task) throw new AppError(404, "TASK_NOT_FOUND", "Không tìm thấy task");
  return task;
}

// Không cho gắn task vào project của người khác
async function assertProjectOwned(userId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true },
  });
  if (!project)
    throw new AppError(404, "PROJECT_NOT_FOUND", "Không tìm thấy project");
}

export const taskService = {
  async list(userId: string) {
    const tasks = await prisma.task.findMany({
      where: { userId, completedAt: null },
      orderBy: { createdAt: "asc" },
    });
    return tasks.map(toPublicTask);
  },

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
        // Lấy các task nằm "sau" con trỏ: hoàn thành sớm hơn, hoặc cùng lúc nhưng id nhỏ hơn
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
      take: opts.limit + 1, // lấy dư 1 dòng để biết còn trang sau không
    });

    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    return {
      tasks: page.map(toPublicTask),
      nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    };
  },

  async create(userId: string, input: CreateTaskInput) {
    if (input.projectId) await assertProjectOwned(userId, input.projectId);

    const task = await prisma.task.create({
      data: {
        userId,
        title: input.title,
        description: input.description,
        priority: input.priority,
        dueDate: input.dueDate ? toDate(input.dueDate) : null,
        projectId: input.projectId ?? null,
      },
    });
    return toPublicTask(task);
  },

  async update(userId: string, id: string, input: UpdateTaskInput) {
    const existing = await findOwned(userId, id);
    if (input.projectId) await assertProjectOwned(userId, input.projectId);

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
    if (input.completed !== undefined) {
      data.completedAt = input.completed
        ? (existing.completedAt ?? new Date())
        : null;
    }

    const task = await prisma.task.update({ where: { id }, data });
    return toPublicTask(task);
  },

  async remove(userId: string, id: string) {
    await findOwned(userId, id);
    await prisma.task.delete({ where: { id } });
  },
};
