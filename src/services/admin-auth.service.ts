import bcrypt from "bcryptjs";
import type { Request } from "express";
import { SUPER_ADMIN_ROLE_ID } from "../config/permissions.js";
import { prisma } from "../lib/prisma.js";
import { signMfaToken, verifyMfaToken } from "../utils/admin-token.js";
import { AppError } from "../utils/app-error.js";
import { decryptSecret } from "../utils/secret-box.js";
import { hashToken } from "../utils/token.js";
import { verifyTotp } from "../utils/totp.js";
import { adminMeService } from "./admin-me.service.js";
import { adminSessionService } from "./admin-session.service.js";
import { auditService, SYSTEM_ACTOR } from "./audit.service.js";
import { systemSettingsService } from "./system-settings.service.js";

// So mật khẩu với một hash giả khi không có người dùng, để thời gian phản hồi không lộ email nào có thật
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

type Candidate = {
  id: string;
  name: string;
  email: string;
  roleId: string | null;
  failedSignIns: number;
};

// Ghi nhận một lần đăng nhập sai; vượt ngưỡng thì khóa tài khoản (trừ Super admin) và thu hồi mọi phiên
async function registerFailure(user: Candidate, req: Request) {
  const settings = await systemSettingsService.get();
  const failed = user.failedSignIns + 1;
  const shouldLock =
    failed >= settings.maxFailedSignIns && user.roleId !== SUPER_ADMIN_ROLE_ID;

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: shouldLock
        ? { failedSignIns: failed, lockedAt: new Date() }
        : { failedSignIns: failed },
    });
    if (!shouldLock) return;

    const now = new Date();
    await tx.adminSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now },
    });
    await auditService.record(
      {
        action: "security.account_locked",
        actor: SYSTEM_ACTOR,
        target: user.email,
        changes: [
          { label: "Status", before: "Active", after: "Locked" },
          {
            label: "Reason",
            before: null,
            after: `${failed} failed sign-ins in a row`,
          },
        ],
        req,
      },
      tx,
    );
  });
}

async function completeSignIn(userId: string, req: Request) {
  const user = await prisma.user.update({
    where: { id: userId },
    data: { failedSignIns: 0, lastSignInAt: new Date() },
  });
  const tokens = await adminSessionService.start(user.id, req);
  await auditService.record({
    action: "security.sign_in",
    actor: { id: user.id, name: user.name, email: user.email },
    req,
  });
  return {
    mfaRequired: false as const,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    user: await adminMeService.getMe(user.id),
  };
}

async function login(email: string, password: string, req: Request) {
  const user = await prisma.user.findUnique({
    where: { email },
    include: { role: true },
  });
  const passwordOk = await bcrypt.compare(
    password,
    user?.passwordHash ?? DUMMY_HASH,
  );
  const actor = { id: user?.id ?? null, name: user?.name ?? email, email };

  const fail = async (
    status: number,
    code: string,
    message: string,
    reason: string,
  ): Promise<never> => {
    await auditService.record({
      action: "security.sign_in_failed",
      actor,
      target: email,
      changes: [{ label: "Reason", before: null, after: reason }],
      req,
    });
    throw new AppError(status, code, message);
  };

  // Sai email hoặc mật khẩu: cùng một thông báo, và chỉ tính vào bộ đếm khi email có thật
  if (!user || !passwordOk) {
    if (user && !user.lockedAt) await registerFailure(user, req);
    return fail(
      401,
      "INVALID_CREDENTIALS",
      "Email hoặc mật khẩu không đúng",
      "Incorrect email or password",
    );
  }

  // Từ đây mật khẩu đã đúng nên mới nói rõ lý do (không lộ thông tin cho người lạ)
  if (user.lockedAt)
    return fail(
      403,
      "ACCOUNT_LOCKED",
      "Tài khoản đã bị khóa",
      "Account locked",
    );
  if (!user.emailVerifiedAt) {
    return fail(
      403,
      "ACCOUNT_PENDING",
      "Tài khoản chưa được kích hoạt",
      "Account not activated",
    );
  }
  if ((user.role?.permissions.length ?? 0) === 0) {
    return fail(
      403,
      "NO_ADMIN_ACCESS",
      "Tài khoản không có quyền truy cập trang quản trị",
      "No admin console access",
    );
  }

  if (user.twoFactorEnabledAt)
    return { mfaRequired: true as const, mfaToken: signMfaToken(user.id) };
  return completeSignIn(user.id, req);
}

// Bước hai khi tài khoản đã bật 2FA
async function verifyTwoFactor(mfaToken: string, code: string, req: Request) {
  let userId: string;
  try {
    userId = verifyMfaToken(mfaToken);
  } catch {
    throw new AppError(
      401,
      "INVALID_MFA_TOKEN",
      "Phiên xác thực đã hết hạn, vui lòng đăng nhập lại",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { role: true },
  });
  if (
    !user ||
    user.lockedAt ||
    !user.twoFactorSecret ||
    !user.twoFactorEnabledAt
  ) {
    throw new AppError(
      401,
      "INVALID_MFA_TOKEN",
      "Phiên xác thực đã hết hạn, vui lòng đăng nhập lại",
    );
  }
  if ((user.role?.permissions.length ?? 0) === 0) {
    throw new AppError(
      403,
      "NO_ADMIN_ACCESS",
      "Tài khoản không có quyền truy cập trang quản trị",
    );
  }

  if (!verifyTotp(decryptSecret(user.twoFactorSecret), code)) {
    await registerFailure(user, req);
    await auditService.record({
      action: "security.sign_in_failed",
      actor: { id: user.id, name: user.name, email: user.email },
      target: user.email,
      changes: [{ label: "Reason", before: null, after: "Invalid 2FA code" }],
      req,
    });
    throw new AppError(401, "INVALID_CODE", "Mã xác thực không đúng");
  }
  return completeSignIn(user.id, req);
}

// Đăng xuất bằng refresh token trong cookie (vẫn dùng được khi access token đã hết hạn)
async function logout(rawToken: string | undefined, req: Request) {
  if (!rawToken) return;
  const hash = hashToken(rawToken);
  const session = await prisma.adminSession.findFirst({
    where: {
      OR: [{ tokenHash: hash }, { prevTokenHash: hash }],
      revokedAt: null,
    },
    include: { user: true },
  });
  if (!session) return;
  await prisma.adminSession.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });
  await auditService.record({
    action: "security.sign_out",
    actor: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
    },
    req,
  });
}

export const adminAuthService = { login, verifyTwoFactor, logout };
