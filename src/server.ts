import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { sessionService } from "./services/session.service.js";
import {
  dispatchReminderEmails,
  fireDueReminders,
  purgeOldNotifications,
} from "./services/reminder.service.js";
import { adminSessionService } from "./services/admin-session.service.js";
import { assertProductionConfig } from "./config/production-checks.js";

assertProductionConfig();

const server = app.listen(env.PORT, () => {
  console.log(`API chạy tại http://localhost:${env.PORT}`);
});

// Bộ hẹn giờ nhắc việc: tạo thông báo rồi gửi email, chạy ngay lúc khởi động và lặp lại mỗi 30 giây
let reminderRunning = false;
const runReminders = async () => {
  if (reminderRunning) return;
  reminderRunning = true;
  try {
    await fireDueReminders();
    await dispatchReminderEmails();
  } catch (e) {
    console.error("[reminders]", e);
  } finally {
    reminderRunning = false;
  }
};
void runReminders();
setInterval(() => void runReminders(), 30_000).unref();
setInterval(
  () =>
    purgeOldNotifications().catch((e) => console.error("[notifications]", e)),
  60 * 60 * 1000,
).unref();

setInterval(
  () =>
    sessionService.cleanupExpired().catch((e) => console.error("[cleanup]", e)),
  60 * 60 * 1000,
).unref();

setInterval(
  () =>
    adminSessionService
      .cleanupExpired()
      .catch((e) => console.error("[admin-sessions]", e)),
  60 * 60 * 1000,
).unref();

const shutdown = async () => {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
