import { randomBytes } from "node:crypto";
import type { Request } from "express";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { signAdminAccessToken } from "../utils/admin-token.js";
import { AppError } from "../utils/app-error.js";
import { describeDevice } from "../utils/device.js";
import { hashToken } from "../utils/token.js";
import { systemSettingsService } from "./system-settings.service.js";

const SESSION_MS = env.ADMIN_SESSION_DAYS * 86_400_000;
const newRefreshToken = () => randomBytes(48).toString("base64url");
const clientInfo = (req: Request) => ({
  ip: req.ip ?? "unknown",
  userAgent: (req.get("user-agent") ?? "").slice(0, 300),
});

// Gọi khi đăng nhập thành công: tạo phiên mới (một thiết bị)
async function start(userId: string, req: Request) {
  const refreshToken = newRefreshToken();
  const session = await prisma.adminSession.create({
    data: {
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt: new Date(Date.now() + SESSION_MS),
      ...clientInfo(req),
    },
  });
  return {
    refreshToken,
    accessToken: signAdminAccessToken(userId, session.id),
  };
}

// Đổi refresh token cũ lấy cặp mới (rotation). Token cũ bị dùng lại => thu hồi cả phiên
async function refresh(rawToken: string | undefined, req: Request) {
  if (!rawToken)
    throw new AppError(401, "NO_REFRESH_TOKEN", "Thiếu refresh token");

  const hash = hashToken(rawToken);
  const session = await prisma.adminSession.findFirst({
    where: { OR: [{ tokenHash: hash }, { prevTokenHash: hash }] },
    include: { user: { select: { lockedAt: true } } },
  });
  if (!session)
    throw new AppError(
      401,
      "INVALID_REFRESH_TOKEN",
      "Refresh token không hợp lệ",
    );
  if (session.revokedAt || session.expiresAt < new Date()) {
    throw new AppError(401, "SESSION_ENDED", "Phiên đăng nhập đã kết thúc");
  }
  const end = () =>
    prisma.adminSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });

  if (session.tokenHash !== hash) {
    await end();
    throw new AppError(
      401,
      "REFRESH_TOKEN_REUSED",
      "Phiên đăng nhập không còn an toàn, vui lòng đăng nhập lại",
    );
  }
  if (session.user.lockedAt) {
    await end();
    throw new AppError(401, "SESSION_ENDED", "Phiên đăng nhập đã kết thúc");
  }

  // Hết phiên do không hoạt động (theo cài đặt hệ thống)
  const settings = await systemSettingsService.get();
  if (
    session.lastUsedAt.getTime() + settings.sessionTimeoutMinutes * 60_000 <
    Date.now()
  ) {
    await end();
    throw new AppError(
      401,
      "SESSION_TIMEOUT",
      "Phiên đăng nhập đã hết hạn do không hoạt động",
    );
  }

  const refreshToken = newRefreshToken();
  // Điều kiện tokenHash: hash để hai request cùng lúc không dùng chung một token
  const claimed = await prisma.adminSession.updateMany({
    where: { id: session.id, tokenHash: hash, revokedAt: null },
    data: {
      tokenHash: hashToken(refreshToken),
      prevTokenHash: hash,
      lastUsedAt: new Date(),
      ...clientInfo(req),
    },
  });
  if (claimed.count === 0)
    throw new AppError(
      401,
      "INVALID_REFRESH_TOKEN",
      "Refresh token không hợp lệ",
    );

  return {
    refreshToken,
    accessToken: signAdminAccessToken(session.userId, session.id),
  };
}

const listFor = async (userId: string, currentSessionId: string) => {
  const rows = await prisma.adminSession.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastUsedAt: "desc" },
  });
  return rows.map((s) => ({
    id: s.id,
    device: describeDevice(s.userAgent),
    ip: s.ip,
    location: "",
    lastActiveAt: s.lastUsedAt.toISOString(),
    current: s.id === currentSessionId,
  }));
};

// Đăng xuất một thiết bị; trả về phiên đã thu hồi (để ghi nhật ký), hoặc null nếu không có
async function revoke(userId: string, sessionId: string) {
  const session = await prisma.adminSession.findFirst({
    where: { id: sessionId, userId, revokedAt: null },
  });
  if (!session) return null;
  await prisma.adminSession.update({
    where: { id: session.id },
    data: { revokedAt: new Date() },
  });
  return session;
}

async function revokeOthers(userId: string, keepSessionId: string) {
  const result = await prisma.adminSession.updateMany({
    where: { userId, id: { not: keepSessionId }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

async function cleanupExpired() {
  const now = Date.now();
  await prisma.adminSession.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: new Date(now - 86_400_000) } },
        { revokedAt: { lt: new Date(now - 30 * 86_400_000) } },
      ],
    },
  });
}

export const adminSessionService = {
  start,
  refresh,
  listFor,
  revoke,
  revokeOthers,
  cleanupExpired,
};
