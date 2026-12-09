import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { sessionService } from "./services/session.service.js";
import {
  fireDueReminders,
  purgeOldNotifications,
} from "./services/reminder.service.js";

const server = app.listen(env.PORT, () => {
  console.log(`API chạy tại http://localhost:${env.PORT}`);
});

// Bộ hẹn giờ nhắc việc: chạy ngay lúc khởi động (bù các mốc nhắc lỡ trong 24 giờ) rồi lặp lại mỗi 30 giây
const runReminders = () =>
  fireDueReminders().catch((e) => console.error("[reminders]", e));
void runReminders();
setInterval(runReminders, 30_000).unref();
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

const shutdown = async () => {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
