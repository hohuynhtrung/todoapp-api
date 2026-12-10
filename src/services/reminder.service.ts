import { prisma } from "../lib/prisma.js";
import { zonedToUtcMs } from "../utils/timezone.js";
import { sendReminderEmail } from "./mail.service.js";

const DAY_MS = 86_400_000;
const MISSED_WINDOW_MS = DAY_MS; // nhắc lỡ trong vòng 24 giờ vẫn được tạo
const EMAIL_WINDOW_MS = 6 * 60 * 60 * 1000; // quá 6 giờ thì không gửi email nữa (thư nhắc muộn vô nghĩa)
const MAX_EMAIL_ATTEMPTS = 3;

function describeOffset(minutes: number) {
  if (minutes % 1440 === 0)
    return minutes === 1440 ? "1 day" : `${minutes / 1440} days`;
  if (minutes % 60 === 0)
    return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return `${minutes} minutes`;
}

const bodyFor = (offset: number, time: string) =>
  offset === 0
    ? `Due now · ${time}`
    : `Due in ${describeOffset(offset)} · ${time}`;

// Tạo thông báo cho mọi mốc nhắc đã đến giờ. Gọi lặp lại mỗi 30 giây.
// dedupeKey là duy nhất nên gọi nhiều lần vẫn không nhắc trùng.
export async function fireDueReminders(nowMs = Date.now()) {
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const from = new Date(`${today}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 2);
  const to = new Date(`${today}T00:00:00Z`);
  to.setUTCDate(to.getUTCDate() + 2); // cửa sổ rộng để bao hết các múi giờ và mốc "1 ngày trước"

  const tasks = await prisma.task.findMany({
    where: {
      completedAt: null,
      dueTime: { not: null },
      reminders: { isEmpty: false },
      dueDate: { gte: from, lte: to },
    },
    select: {
      id: true,
      userId: true,
      title: true,
      dueDate: true,
      dueTime: true,
      reminders: true,
      user: {
        select: { timeZone: true, emailReminders: true, emailVerifiedAt: true },
      },
    },
  });

  const data = [];
  for (const t of tasks) {
    if (!t.dueDate || !t.dueTime) continue;
    const dueIso = t.dueDate.toISOString().slice(0, 10);
    let dueMs: number;
    try {
      dueMs = zonedToUtcMs(dueIso, t.dueTime, t.user.timeZone);
    } catch {
      dueMs = zonedToUtcMs(dueIso, t.dueTime, "UTC");
    }
    const wantsEmail = t.user.emailReminders && t.user.emailVerifiedAt !== null;

    for (const offset of t.reminders) {
      const at = dueMs - offset * 60_000;
      if (at > nowMs || at < nowMs - MISSED_WINDOW_MS) continue;
      data.push({
        userId: t.userId,
        taskId: t.id,
        kind: "reminder",
        title: t.title,
        body: bodyFor(offset, t.dueTime),
        remindAt: new Date(at),
        dedupeKey: `${t.id}:${dueIso}:${t.dueTime}:${offset}`,
        emailStatus: wantsEmail ? ("PENDING" as const) : ("NONE" as const),
      });
    }
  }

  if (data.length > 0)
    await prisma.notification.createMany({ data, skipDuplicates: true });
  return data.length;
}

// Gửi email cho các thông báo đang PENDING, gộp theo từng người dùng (một thư cho nhiều nhắc việc)
export async function dispatchReminderEmails() {
  const pending = await prisma.notification.findMany({
    where: {
      emailStatus: "PENDING",
      emailAttempts: { lt: MAX_EMAIL_ATTEMPTS },
      createdAt: { gt: new Date(Date.now() - EMAIL_WINDOW_MS) },
    },
    orderBy: { createdAt: "asc" },
    take: 500,
    select: { id: true, userId: true, title: true, body: true },
  });
  if (pending.length === 0) return 0;

  const byUser = new Map<string, typeof pending>();
  for (const n of pending)
    byUser.set(n.userId, [...(byUser.get(n.userId) ?? []), n]);

  const users = await prisma.user.findMany({
    where: { id: { in: [...byUser.keys()] } },
    select: {
      id: true,
      email: true,
      name: true,
      emailReminders: true,
      emailVerifiedAt: true,
    },
  });

  let sent = 0;
  for (const user of users) {
    const items = byUser.get(user.id) ?? [];
    const ids = items.map((i) => i.id);

    // Người dùng đã tắt email trong lúc chờ: bỏ qua, không gửi
    if (!user.emailReminders || !user.emailVerifiedAt) {
      await prisma.notification.updateMany({
        where: { id: { in: ids } },
        data: { emailStatus: "NONE" },
      });
      continue;
    }

    try {
      await sendReminderEmail(
        user.email,
        user.name,
        items.map((i) => ({ title: i.title, body: i.body })),
      );
      await prisma.notification.updateMany({
        where: { id: { in: ids } },
        data: { emailStatus: "SENT" },
      });
      sent += ids.length;
    } catch (err) {
      console.error("[reminders] gửi email thất bại:", err);
      await prisma.notification.updateMany({
        where: { id: { in: ids } },
        data: { emailAttempts: { increment: 1 } },
      });
      await prisma.notification.updateMany({
        where: { id: { in: ids }, emailAttempts: { gte: MAX_EMAIL_ATTEMPTS } },
        data: { emailStatus: "FAILED" },
      });
    }
  }
  return sent;
}

// Dọn thông báo cũ hơn 30 ngày
export async function purgeOldNotifications() {
  await prisma.notification.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 30 * DAY_MS) } },
  });
}
