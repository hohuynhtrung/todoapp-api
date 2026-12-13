import { Router } from "express";
import {
  enforceTwoFactor,
  requirePermission,
} from "../../middlewares/admin-auth.middleware.js";
import { actorOf } from "../../services/audit.service.js";
import { systemSettingsService } from "../../services/system-settings.service.js";
import { ok } from "../../utils/respond.js";
import { updateSettingsSchema } from "../../validators/admin.validator.js";

const router = Router();

// Ai vào được admin console cũng đọc được (giao diện cần quy tắc mật khẩu và chính sách 2FA)
router.get("/", async (_req, res) =>
  ok(res, {
    settings: systemSettingsService.toPublic(await systemSettingsService.get()),
  }),
);

router.patch(
  "/",
  enforceTwoFactor,
  requirePermission("settings:manage"),
  async (req, res) => {
    const patch = updateSettingsSchema.parse(req.body);
    ok(res, {
      settings: await systemSettingsService.update(patch, actorOf(req), req),
    });
  },
);

export default router;
