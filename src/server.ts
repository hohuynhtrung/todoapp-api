import { app } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { sessionService } from "./services/session.service.js";

const server = app.listen(env.PORT, () => {
  console.log(`API chạy tại http://localhost:${env.PORT}`);
});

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
