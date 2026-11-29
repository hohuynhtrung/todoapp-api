import { env } from "../config/env.js";
import { sessionService } from "../services/session.service.js";
import type { Request, Response } from "express";
import { authService } from "../services/auth.service.js";
import {
  emailOnlySchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  tokenSchema,
} from "../validators/auth.validator.js";

const REFRESH_COOKIE = "refresh_token";

const cookieOptions = {
  httpOnly: true, // JS trên trình duyệt không đọc được
  secure: env.NODE_ENV === "production", // production bắt buộc HTTPS
  sameSite: "lax" as const,
  path: "/api/auth", // chỉ gửi cookie tới các route auth
};

const setRefreshCookie = (res: Response, token: string) =>
  res.cookie(REFRESH_COOKIE, token, {
    ...cookieOptions,
    maxAge: env.REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000,
  });

const clearRefreshCookie = (res: Response) =>
  res.clearCookie(REFRESH_COOKIE, cookieOptions);

const ok = (
  res: Response,
  data: unknown = null,
  message?: string,
  status = 200,
) => res.status(status).json({ success: true, message, data });

export const register = async (req: Request, res: Response) => {
  const user = await authService.register(registerSchema.parse(req.body));
  ok(
    res,
    { user },
    "Đăng ký thành công. Vui lòng kiểm tra email để xác thực tài khoản.",
    201,
  );
};

export const verifyEmail = async (req: Request, res: Response) => {
  const { token } = tokenSchema.parse(req.body);
  const user = await authService.verifyEmail(token);
  ok(res, { user }, "Xác thực email thành công");
};

export const resendVerification = async (req: Request, res: Response) => {
  const { email } = emailOnlySchema.parse(req.body);
  await authService.resendVerification(email);
  ok(
    res,
    null,
    "Nếu email tồn tại và chưa xác thực, chúng tôi đã gửi lại email xác thực.",
  );
};

export const login = async (req: Request, res: Response) => {
  const { email, password } = loginSchema.parse(req.body);
  const { accessToken, refreshToken, user } = await authService.login(
    email,
    password,
  );
  setRefreshCookie(res, refreshToken);
  ok(res, { accessToken, user }, "Đăng nhập thành công");
};

export const forgotPassword = async (req: Request, res: Response) => {
  const { email } = emailOnlySchema.parse(req.body);
  await authService.forgotPassword(email);
  ok(
    res,
    null,
    "Nếu email tồn tại, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu.",
  );
};

export const resetPassword = async (req: Request, res: Response) => {
  const { token, password } = resetPasswordSchema.parse(req.body);
  await authService.resetPassword(token, password);
  ok(res, null, "Đặt lại mật khẩu thành công. Hãy đăng nhập lại.");
};

export const me = async (req: Request, res: Response) => {
  ok(res, { user: await authService.getMe(req.userId!) });
};

export const refresh = async (req: Request, res: Response) => {
  try {
    const tokens = await sessionService.refresh(req.cookies?.[REFRESH_COOKIE]);
    setRefreshCookie(res, tokens.refreshToken);
    ok(res, { accessToken: tokens.accessToken }, "Làm mới token thành công");
  } catch (err) {
    clearRefreshCookie(res); // token hỏng thì xóa luôn cookie
    throw err;
  }
};

export const logout = async (req: Request, res: Response) => {
  await sessionService.revoke(req.cookies?.[REFRESH_COOKIE]);
  clearRefreshCookie(res);
  ok(res, null, "Đã đăng xuất");
};

export const logoutAll = async (req: Request, res: Response) => {
  await sessionService.revokeAll(req.userId!);
  clearRefreshCookie(res);
  ok(res, null, "Đã đăng xuất khỏi mọi thiết bị");
};
