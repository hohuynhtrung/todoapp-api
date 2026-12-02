import { prisma } from "../lib/prisma.js";
import { decodeCursor, encodeCursor } from "../utils/cursor.js";
import type { ActivityEvent, Prisma } from "../generated/prisma/client.js";

type Db = Prisma.TransactionClient; // truyền tx vào để ghi cùng transaction với thao tác gốc

type DbAction = "ADDED" | "COMPLETED" | "UNCOMPLETED" | "DELETED";

export type ActivityEntry = {
  userId: string;
  action: DbAction;
  taskId: string;
  taskTitle: string;
  projectId: string | null;
  projectName: string | null;
};

export const logActivity = (db: Db, entry: ActivityEntry) =>
  db.activityEvent.create({ data: entry });

export type ListActivityOptions = {
  limit: number;
  cursor?: string;
  projectId?: string; // id project hoặc "inbox"
  action?: "added" | "completed" | "uncompleted" | "deleted";
  from?: Date;
  to?: Date;
};

const ACTION_TO_DB = {
  added: "ADDED",
  completed: "COMPLETED",
  uncompleted: "UNCOMPLETED",
  deleted: "DELETED",
} as const;

const toPublicEvent = (e: ActivityEvent) => ({
  id: e.id,
  action: e.action.toLowerCase(),
  taskId: e.taskId,
  taskTitle: e.taskTitle,
  projectId: e.projectId,
  projectName: e.projectName,
  occurredAt: e.occurredAt.toISOString(),
});

export const activityService = {
  // Mới nhất trước, phân trang theo con trỏ (occurredAt, id)
  async list(userId: string, opts: ListActivityOptions) {
    const cur = opts.cursor ? decodeCursor(opts.cursor) : null;

    const rows = await prisma.activityEvent.findMany({
      where: {
        userId,
        ...(opts.action ? { action: ACTION_TO_DB[opts.action] } : {}),
        ...(opts.projectId
          ? { projectId: opts.projectId === "inbox" ? null : opts.projectId }
          : {}),
        ...(opts.from || opts.to
          ? {
              occurredAt: {
                ...(opts.from ? { gte: opts.from } : {}),
                ...(opts.to ? { lt: opts.to } : {}),
              },
            }
          : {}),
        // Lấy các dòng nằm "sau" con trỏ: xảy ra sớm hơn, hoặc cùng lúc nhưng id nhỏ hơn
        ...(cur
          ? {
              OR: [
                { occurredAt: { lt: cur.at } },
                { occurredAt: cur.at, id: { lt: cur.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
      take: opts.limit + 1, // lấy dư 1 dòng để biết còn trang sau không
    });

    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const last = page[page.length - 1];
    return {
      events: page.map(toPublicEvent),
      nextCursor:
        hasMore && last ? encodeCursor(last.occurredAt, last.id) : null,
    };
  },
};
