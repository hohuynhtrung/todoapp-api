import type { RequestHandler } from "express";
import { prisma } from "../lib/prisma.js";
import { systemSettingsService } from "../services/system-settings.service.js";
import { verifyAdminAccessToken } from "../utils/admin-token.js";
import { AppError } from "../utils/app-error.js";

// Xác thực người dùng admin console. Mỗi request tra phiên và người dùng trong cơ sở dữ liệu,
// nên khóa tài khoản, đổi vai trò, đăng xuất thiết bị có hiệu lực ngay (không đợi token hết hạn)
export const requireAdmin: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer "))
    throw new AppError(401, "UNAUTHORIZED", "Thiếu access token");

  let claims: { userId: string; sessionId: string };
  try {
    claims = verifyAdminAccessToken(header.slice(7));
  } catch {
    throw new AppError(
      401,
      "UNAUTHORIZED",
      "Token không hợp lệ hoặc đã hết hạn",
    );
  }

  const session = await prisma.adminSession.findUnique({
    where: { id: claims.sessionId },
    include: { user: { include: { role: true } } },
  });
  if (
    !session ||
    session.userId !== claims.userId ||
    session.revokedAt ||
    session.expiresAt < new Date()
  ) {
    throw new AppError(401, "SESSION_ENDED", "Phiên đăng nhập đã kết thúc");
  }

  const { user } = session;
  if (user.lockedAt)
    throw new AppError(403, "ACCOUNT_LOCKED", "Tài khoản đã bị khóa");
  const permissions = user.role?.permissions ?? [];
  if (permissions.length === 0) {
    throw new AppError(
      403,
      "NO_ADMIN_ACCESS",
      "Tài khoản không có quyền truy cập trang quản trị",
    );
  }

  req.admin = {
    userId: user.id,
    sessionId: session.id,
    name: user.name,
    email: user.email,
    roleId: user.roleId ?? "",
    twoFactor: user.twoFactorEnabledAt !== null,
    permissions: new Set(permissions),
  };
  next();
};

// Quyền được kiểm tra Ở SERVER cho từng API; ẩn nút trong giao diện không phải bảo mật
export const requirePermission =
  (permission: string): RequestHandler =>
  (req, _res, next) => {
    if (!req.admin?.permissions.has(permission)) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Bạn không có quyền thực hiện thao tác này",
      );
    }
    next();
  };

// Chính sách "bắt buộc 2FA": chưa bật 2FA thì chỉ dùng được /me, /auth và xem cài đặt
export const enforceTwoFactor: RequestHandler = async (req, _res, next) => {
  if (!req.admin?.twoFactor) {
    const settings = await systemSettingsService.get();
    if (settings.requireTwoFactorForAdmins) {
      throw new AppError(
        403,
        "TWO_FACTOR_REQUIRED",
        "Bạn cần bật xác thực hai bước trước khi tiếp tục",
      );
    }
  }
  next();
};
