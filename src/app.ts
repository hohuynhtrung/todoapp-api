import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { env } from "./config/env.js";
import authRoutes from "./routes/auth.routes.js";
import taskRoutes from "./routes/task.routes.js";
import projectRoutes from "./routes/project.routes.js";
import activityRoutes from "./routes/activity.routes.js";
import labelRoutes from "./routes/label.routes.js";
import filterRoutes from "./routes/filter.routes.js";
import sectionRoutes from "./routes/section.routes.js";
import notificationRoutes from "./routes/notification.routes.js";
import settingsRoutes from "./routes/settings.routes.js";
import { errorHandler, notFound } from "./middlewares/error.middleware.js";
import adminRoutes from "./routes/admin/index.js";
import shareRoutes from "./routes/share.routes.js";

export const app = express();

app.set("trust proxy", env.TRUST_PROXY_HOPS); // đứng sau Vercel và Render: lấy đúng IP cho giới hạn tần suất và nhật ký
app.use(helmet());
// Không cho CDN hay trình duyệt lưu bản sao phản hồi API (có chứa token)
app.use("/api", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(cors({ origin: [env.CLIENT_URL, env.ADMIN_URL], credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 100 });
app.use("/api/auth", authLimiter, authRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/sections", sectionRoutes);
app.use("/api/activity", activityRoutes);
app.use("/api/labels", labelRoutes);
app.use("/api/filters", filterRoutes);
app.use("/api/sections", sectionRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/admin/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 60 }));
app.use("/api/admin", adminRoutes);
app.use("/api/shared", rateLimit({ windowMs: 15 * 60 * 1000, limit: 120 }));
app.use("/api", shareRoutes);

app.use(notFound);
app.use(errorHandler);
