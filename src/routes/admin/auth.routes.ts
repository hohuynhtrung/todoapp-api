import { Router, type RequestHandler } from "express";
import { env } from "../../config/env.js";
import { adminAuthService } from "../../services/admin-auth.service.js";
import { adminSessionService } from "../../services/admin-session.service.js";
import { AppError } from "../../utils/app-error.js";
import { ok } from "../../utils/respond.js";
import {
  loginSchema,
  verifyTwoFactorSchema,
} from "../../validators/admin.validator.js";

const COOKIE = "admin_refresh_token";
const prod = env.NODE_ENV === "production";
const cookieBase = {
  httpOnly: true,
  secure: prod,
  sameSite: (prod ? "none" : "lax") as "none" | "lax",
  path: "/api/admin/auth",
};
const cookieOptions = {
  ...cookieBase,
  maxAge: env.ADMIN_SESSION_DAYS * 86_400_000,
};

// Các API dùng cookie phải kèm header riêng: buộc trình duyệt kiểm tra CORS trước, chặn gọi chéo trang (CSRF)
const requireClientHeader: RequestHandler = (req, _res, next) => {
  if (req.get("x-admin-client") !== "1") {
    throw new AppError(403, "FORBIDDEN", "Thiếu header X-Admin-Client");
  }
  next();
};

const router = Router();

router.post("/login", async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const result = await adminAuthService.login(email, password, req);
  if (result.mfaRequired)
    return ok(res, { mfaRequired: true, mfaToken: result.mfaToken });
  res.cookie(COOKIE, result.refreshToken, cookieOptions);
  ok(res, {
    mfaRequired: false,
    accessToken: result.accessToken,
    user: result.user,
  });
});

router.post("/verify-2fa", async (req, res) => {
  const { mfaToken, code } = verifyTwoFactorSchema.parse(req.body);
  const result = await adminAuthService.verifyTwoFactor(mfaToken, code, req);
  res.cookie(COOKIE, result.refreshToken, cookieOptions);
  ok(res, { accessToken: result.accessToken, user: result.user });
});

router.post("/refresh", requireClientHeader, async (req, res) => {
  const tokens = await adminSessionService.refresh(req.cookies?.[COOKIE], req);
  res.cookie(COOKIE, tokens.refreshToken, cookieOptions);
  ok(res, { accessToken: tokens.accessToken });
});

router.post("/logout", requireClientHeader, async (req, res) => {
  await adminAuthService.logout(req.cookies?.[COOKIE], req);
  res.clearCookie(COOKIE, cookieBase);
  ok(res);
});

export default router;
