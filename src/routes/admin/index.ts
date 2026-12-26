import { Router } from "express";
import { PERMISSION_GROUPS } from "../../config/permissions.js";
import {
  enforceTwoFactor,
  requireAdmin,
  requirePermission,
} from "../../middlewares/admin-auth.middleware.js";
import { ok } from "../../utils/respond.js";
import auditRoutes from "./audit.routes.js";
import authRoutes from "./auth.routes.js";
import dashboardRoutes from "./dashboard.routes.js";
import meRoutes from "./me.routes.js";
import rolesRoutes from "./roles.routes.js";
import settingsRoutes from "./settings.routes.js";
import usersRoutes from "./users.routes.js";
import contentRoutes from "./content.routes.js";
import reportsRoutes from "./reports.routes.js";

const router = Router();

// Không cần access token: đăng nhập, xác thực 2FA, làm mới phiên, đăng xuất
router.use("/auth", authRoutes);

// Từ đây trở xuống cần đăng nhập admin console
router.use(requireAdmin);
router.use("/me", meRoutes);
router.use("/settings", settingsRoutes);
router.use("/content", contentRoutes);

// Các API quản trị: nếu chính sách bắt buộc 2FA thì phải bật 2FA trước
router.use(enforceTwoFactor);
router.use("/dashboard", dashboardRoutes);
router.use("/users", usersRoutes);
router.use("/roles", rolesRoutes);
router.use("/audit-logs", auditRoutes);
router.get("/permissions", requirePermission("roles:view"), (_req, res) =>
  ok(res, { groups: PERMISSION_GROUPS }),
);
router.use("/reports", reportsRoutes);

export default router;
