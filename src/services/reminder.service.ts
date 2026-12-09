import { prisma } from "../lib/prisma.js";
import { zonedToUtcMs } from "../utils/timezone.js";

const DAY_MS = 86_400_000;
const MISSED_WINDOW_MS = DAY_MS; // nhắc lỡ trong vòng 24 giờ vẫn được tạo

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
// dedupeKey là duy nhất nên gọi nhiều lần (hoặc chạy nhiều bản server) vẫn không nhắc trùng.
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
      user: { select: { timeZone: true } },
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
      });
    }
  }

  if (data.length > 0)
    await prisma.notification.createMany({ data, skipDuplicates: true });
  return data.length;
}

// Dọn thông báo cũ hơn 30 ngày
export async function purgeOldNotifications() {
  await prisma.notification.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - 30 * DAY_MS) } },
  });
}
