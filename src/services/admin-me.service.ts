import bcrypt from "bcryptjs";
import type { Request } from "express";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { decryptSecret, encryptSecret } from "../utils/secret-box.js";
import { generateSecret, otpauthUrl, verifyTotp } from "../utils/totp.js";
import { adminSessionService } from "./admin-session.service.js";
import { auditService, type AuditActor } from "./audit.service.js";
import { systemSettingsService } from "./system-settings.service.js";

async function getMe(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { role: true },
  });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  const settings = await systemSettingsService.get();
  const twoFactor = user.twoFactorEnabledAt !== null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.roleId,
    roleName: user.role?.name ?? "",
    permissions: user.role?.permissions ?? [],
    twoFactor,
    // true: chính sách bắt buộc 2FA mà người này chưa bật (giao diện hiện thanh nhắc, server chặn các API khác)
    twoFactorRequired: settings.requireTwoFactorForAdmins && !twoFactor,
    createdAt: user.createdAt.toISOString(),
  };
}

const actorOfUser = (u: {
  id: string;
  name: string;
  email: string;
}): AuditActor => ({
  id: u.id,
  name: u.name,
  email: u.email,
});

async function updateProfile(userId: string, name: string, req: Request) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  if (user.name !== name) {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { name } });
      await auditService.record(
        {
          action: "user.profile_update",
          actor: actorOfUser(user),
          changes: [{ label: "Name", before: user.name, after: name }],
          req,
        },
        tx,
      );
    });
  }
  return getMe(userId);
}

async function changePassword(
  userId: string,
  sessionId: string,
  current: string,
  next: string,
  req: Request,
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");

  if (!(await bcrypt.compare(current, user.passwordHash))) {
    throw new AppError(
      400,
      "INVALID_CURRENT_PASSWORD",
      "Mật khẩu hiện tại không đúng",
    );
  }
  if (current === next) {
    throw new AppError(
      400,
      "SAME_PASSWORD",
      "Mật khẩu mới phải khác mật khẩu hiện tại",
    );
  }
  systemSettingsService.assertPasswordPolicy(
    next,
    await systemSettingsService.get(),
  );

  const passwordHash = await bcrypt.hash(next, 12);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    // Đổi mật khẩu: các thiết bị khác phải đăng nhập lại (cả admin console lẫn ứng dụng Todoist)
    await tx.adminSession.updateMany({
      where: { userId, id: { not: sessionId }, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await auditService.record(
      { action: "security.password_change", actor: actorOfUser(user), req },
      tx,
    );
  });
}

// Bước 1: tạo mã bí mật (lưu mã hóa, chưa bật). Giao diện hiện mã QR từ otpauthUrl
async function startTwoFactorSetup(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  if (user.twoFactorEnabledAt)
    throw new AppError(
      409,
      "TWO_FACTOR_ALREADY_ENABLED",
      "Xác thực hai bước đã được bật",
    );

  const secret = generateSecret();
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorSecret: encryptSecret(secret) },
  });
  return { secret, otpauthUrl: otpauthUrl(user.email, secret) };
}

// Bước 2: nhập mã 6 số từ ứng dụng để xác nhận rồi mới bật
async function enableTwoFactor(userId: string, code: string, req: Request) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  if (user.twoFactorEnabledAt)
    throw new AppError(
      409,
      "TWO_FACTOR_ALREADY_ENABLED",
      "Xác thực hai bước đã được bật",
    );
  if (!user.twoFactorSecret)
    throw new AppError(
      400,
      "TWO_FACTOR_NOT_STARTED",
      "Hãy bắt đầu thiết lập trước",
    );
  if (!verifyTotp(decryptSecret(user.twoFactorSecret), code)) {
    throw new AppError(400, "INVALID_CODE", "Mã xác thực không đúng");
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { twoFactorEnabledAt: new Date() },
    });
    await auditService.record(
      {
        action: "security.two_factor_enabled",
        actor: actorOfUser(user),
        changes: [
          {
            label: "Two-factor authentication",
            before: "Disabled",
            after: "Enabled",
          },
        ],
        req,
      },
      tx,
    );
  });
  return getMe(userId);
}

async function disableTwoFactor(
  userId: string,
  password: string,
  req: Request,
) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  if (!user.twoFactorEnabledAt)
    throw new AppError(
      409,
      "TWO_FACTOR_NOT_ENABLED",
      "Xác thực hai bước chưa được bật",
    );
  if ((await systemSettingsService.get()).requireTwoFactorForAdmins) {
    throw new AppError(
      403,
      "TWO_FACTOR_REQUIRED",
      "Tổ chức yêu cầu bật xác thực hai bước nên không thể tắt",
    );
  }
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(400, "INVALID_CURRENT_PASSWORD", "Mật khẩu không đúng");
  }

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { twoFactorEnabledAt: null, twoFactorSecret: null },
    });
    await auditService.record(
      {
        action: "security.two_factor_disabled",
        actor: actorOfUser(user),
        changes: [
          {
            label: "Two-factor authentication",
            before: "Enabled",
            after: "Disabled",
          },
        ],
        req,
      },
      tx,
    );
  });
  return getMe(userId);
}

async function revokeSession(
  userId: string,
  currentSessionId: string,
  sessionId: string,
  req: Request,
) {
  if (sessionId === currentSessionId) {
    throw new AppError(
      400,
      "CURRENT_SESSION",
      "Dùng chức năng đăng xuất để thoát thiết bị này",
    );
  }
  const session = await adminSessionService.revoke(userId, sessionId);
  if (!session)
    throw new AppError(
      404,
      "SESSION_NOT_FOUND",
      "Không tìm thấy phiên đăng nhập",
    );
  await auditService.record({
    action: "security.session_revoked",
    actor: { id: userId, name: req.admin!.name, email: req.admin!.email },
    changes: [
      {
        label: "Device",
        before: session.userAgent ? `${session.ip}` : null,
        after: null,
      },
    ],
    req,
  });
}

async function revokeOtherSessions(
  userId: string,
  currentSessionId: string,
  req: Request,
) {
  const count = await adminSessionService.revokeOthers(
    userId,
    currentSessionId,
  );
  if (count > 0) {
    await auditService.record({
      action: "security.session_revoked",
      actor: { id: userId, name: req.admin!.name, email: req.admin!.email },
      changes: [
        {
          label: "Devices",
          before: `${count} ${count === 1 ? "session" : "sessions"}`,
          after: null,
        },
      ],
      req,
    });
  }
  return count;
}

export const adminMeService = {
  getMe,
  updateProfile,
  changePassword,
  startTwoFactorSetup,
  enableTwoFactor,
  disableTwoFactor,
  revokeSession,
  revokeOtherSessions,
};
