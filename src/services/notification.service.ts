import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { Notification } from "../generated/prisma/client.js";

const toPublic = (n: Notification) => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  body: n.body,
  taskId: n.taskId,
  remindAt: n.remindAt ? n.remindAt.toISOString() : null,
  readAt: n.readAt ? n.readAt.toISOString() : null,
  createdAt: n.createdAt.toISOString(),
});

export const notificationService = {
  async list(userId: string, limit: number) {
    const [rows, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
      }),
      prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { notifications: rows.map(toPublic), unreadCount };
  },

  async markRead(userId: string, id: string) {
    const exists = await prisma.notification.findFirst({
      where: { id, userId },
      select: { id: true },
    });
    if (!exists)
      throw new AppError(
        404,
        "NOTIFICATION_NOT_FOUND",
        "Không tìm thấy thông báo",
      );
    await prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: new Date() },
    });
  },

  async markAllRead(userId: string) {
    await prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
  },
};
