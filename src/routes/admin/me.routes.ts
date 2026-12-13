import { Router } from "express";
import { adminMeService } from "../../services/admin-me.service.js";
import { adminSessionService } from "../../services/admin-session.service.js";
import { ok } from "../../utils/respond.js";
import {
  changePasswordSchema,
  disableTwoFactorSchema,
  enableTwoFactorSchema,
  updateProfileSchema,
} from "../../validators/admin.validator.js";

// Tài khoản của chính mình: cần đăng nhập, không cần quyền cụ thể, và dùng được cả khi chưa bật 2FA bắt buộc
const router = Router();

router.get("/", async (req, res) =>
  ok(res, { user: await adminMeService.getMe(req.admin!.userId) }),
);

router.patch("/", async (req, res) => {
  const { name } = updateProfileSchema.parse(req.body);
  ok(res, {
    user: await adminMeService.updateProfile(req.admin!.userId, name, req),
  });
});

router.post("/password", async (req, res) => {
  const { currentPassword, newPassword } = changePasswordSchema.parse(req.body);
  await adminMeService.changePassword(
    req.admin!.userId,
    req.admin!.sessionId,
    currentPassword,
    newPassword,
    req,
  );
  ok(res);
});

router.post("/2fa/setup", async (req, res) =>
  ok(res, await adminMeService.startTwoFactorSetup(req.admin!.userId)),
);

router.post("/2fa/enable", async (req, res) => {
  const { code } = enableTwoFactorSchema.parse(req.body);
  ok(res, {
    user: await adminMeService.enableTwoFactor(req.admin!.userId, code, req),
  });
});

router.post("/2fa/disable", async (req, res) => {
  const { password } = disableTwoFactorSchema.parse(req.body);
  ok(res, {
    user: await adminMeService.disableTwoFactor(
      req.admin!.userId,
      password,
      req,
    ),
  });
});

router.get("/sessions", async (req, res) =>
  ok(res, {
    sessions: await adminSessionService.listFor(
      req.admin!.userId,
      req.admin!.sessionId,
    ),
  }),
);

router.post("/sessions/revoke-others", async (req, res) => {
  const count = await adminMeService.revokeOtherSessions(
    req.admin!.userId,
    req.admin!.sessionId,
    req,
  );
  ok(res, { revoked: count });
});

router.delete("/sessions/:id", async (req, res) => {
  await adminMeService.revokeSession(
    req.admin!.userId,
    req.admin!.sessionId,
    String(req.params.id),
    req,
  );
  ok(res);
});

export default router;
