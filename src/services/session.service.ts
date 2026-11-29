import crypto from "node:crypto";
import { prisma } from "../lib/prisma.js";
import { env } from "../config/env.js";
import { AppError } from "../utils/app-error.js";
import {
  generateRawToken,
  hashToken,
  signAccessToken,
} from "../utils/token.js";

const DAY = 24 * 60 * 60 * 1000;

async function createRefreshToken(
  userId: string,
  familyId: string = crypto.randomUUID(),
) {
  const raw = generateRawToken();
  await prisma.refreshToken.create({
    data: {
      userId,
      familyId,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_DAYS * DAY),
    },
  });
  return raw;
}

export const sessionService = {
  // Gọi khi đăng nhập thành công
  async start(userId: string) {
    return {
      accessToken: signAccessToken(userId),
      refreshToken: await createRefreshToken(userId),
    };
  },

  // Đổi refresh token cũ lấy cặp token mới (rotation)
  async refresh(rawToken: string | undefined) {
    if (!rawToken)
      throw new AppError(401, "NO_REFRESH_TOKEN", "Thiếu refresh token");

    const record = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
    });
    if (!record)
      throw new AppError(
        401,
        "INVALID_REFRESH_TOKEN",
        "Refresh token không hợp lệ",
      );

    // Token đã bị thu hồi mà vẫn được dùng lại => nghi bị đánh cắp, thu hồi cả family
    if (record.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { familyId: record.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new AppError(
        401,
        "REFRESH_TOKEN_REUSED",
        "Phiên đăng nhập không còn an toàn, vui lòng đăng nhập lại",
      );
    }

    if (record.expiresAt < new Date()) {
      throw new AppError(
        401,
        "REFRESH_TOKEN_EXPIRED",
        "Refresh token đã hết hạn",
      );
    }

    // Thu hồi token cũ (điều kiện revokedAt: null để tránh 2 request cùng lúc dùng chung 1 token)
    const claimed = await prisma.refreshToken.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 0) {
      throw new AppError(
        401,
        "INVALID_REFRESH_TOKEN",
        "Refresh token không hợp lệ",
      );
    }

    return {
      accessToken: signAccessToken(record.userId),
      refreshToken: await createRefreshToken(record.userId, record.familyId),
    };
  },

  // Đăng xuất thiết bị hiện tại
  async revoke(rawToken: string | undefined) {
    if (!rawToken) return;
    await prisma.refreshToken.updateMany({
      where: { tokenHash: hashToken(rawToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  // Đăng xuất mọi thiết bị
  async revokeAll(userId: string) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  // Dọn token hết hạn cho DB gọn
  async cleanupExpired() {
    const now = new Date();
    await prisma.$transaction([
      prisma.refreshToken.deleteMany({ where: { expiresAt: { lt: now } } }),
      prisma.token.deleteMany({ where: { expiresAt: { lt: now } } }),
    ]);
  },
};
