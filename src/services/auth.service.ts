import bcrypt from "bcryptjs";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { sessionService } from "./session.service.js";
import { generateRawToken, hashToken } from "../utils/token.js";
import {
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "./mail.service.js";
import type { User } from "../generated/prisma/client.js";

const HOUR = 60 * 60 * 1000;
const VERIFY_TTL = 24 * HOUR;
const RESET_TTL = HOUR;
type TokenKind = "EMAIL_VERIFY" | "PASSWORD_RESET";

const toPublicUser = (u: User) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  emailVerified: u.emailVerifiedAt !== null,
  createdAt: u.createdAt,
});

// Tạo token mới (xóa token cũ cùng loại của user), trả về token gốc để gửi email
async function issueToken(userId: string, type: TokenKind, ttlMs: number) {
  const raw = generateRawToken();
  await prisma.token.deleteMany({ where: { userId, type } });
  await prisma.token.create({
    data: {
      userId,
      type,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + ttlMs),
    },
  });
  return raw;
}

// Kiểm tra token hợp lệ rồi xóa (dùng 1 lần), trả về userId
async function consumeToken(raw: string, type: TokenKind) {
  const record = await prisma.token.findUnique({
    where: { tokenHash: hashToken(raw) },
  });
  if (!record || record.type !== type || record.expiresAt < new Date()) {
    throw new AppError(
      400,
      "INVALID_TOKEN",
      "Token không hợp lệ hoặc đã hết hạn",
    );
  }
  await prisma.token.delete({ where: { id: record.id } });
  return record.userId;
}

// Gửi mail lỗi không được làm hỏng luồng chính (user có thể gửi lại)
async function safeSend(task: () => Promise<void>) {
  try {
    await task();
  } catch (e) {
    console.error("[mail] gửi thất bại:", e);
  }
}

export const authService = {
  async register(input: { name: string; email: string; password: string }) {
    const exists = await prisma.user.findUnique({
      where: { email: input.email },
    });
    if (exists) throw new AppError(409, "EMAIL_TAKEN", "Email đã được đăng ký");

    const passwordHash = await bcrypt.hash(input.password, 12);
    const user = await prisma.user.create({
      data: { name: input.name, email: input.email, passwordHash },
    });

    const raw = await issueToken(user.id, "EMAIL_VERIFY", VERIFY_TTL);
    void safeSend(() => sendVerificationEmail(user.email, user.name, raw));
    return toPublicUser(user);
  },

  async verifyEmail(rawToken: string) {
    const userId = await consumeToken(rawToken, "EMAIL_VERIFY");
    const user = await prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
    return toPublicUser(user);
  },

  // Luôn trả thành công để không lộ email nào đã đăng ký
  async resendVerification(email: string) {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user && !user.emailVerifiedAt) {
      const raw = await issueToken(user.id, "EMAIL_VERIFY", VERIFY_TTL);
      void safeSend(() => sendVerificationEmail(user.email, user.name, raw));
    }
  },

  async login(email: string, password: string) {
    const user = await prisma.user.findUnique({ where: { email } });
    const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!user || !ok)
      throw new AppError(
        401,
        "INVALID_CREDENTIALS",
        "Email hoặc mật khẩu không đúng",
      );
    if (!user.emailVerifiedAt) {
      throw new AppError(
        403,
        "EMAIL_NOT_VERIFIED",
        "Vui lòng xác thực email trước khi đăng nhập",
      );
    }
    if (user.lockedAt) {
      throw new AppError(
        403,
        "ACCOUNT_LOCKED",
        "Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên",
      );
    }
    const { accessToken, refreshToken } = await sessionService.start(user.id);
    await prisma.user.update({
      where: { id: user.id },
      data: { lastSignInAt: new Date() },
    });
    return { accessToken, refreshToken, user: toPublicUser(user) };
  },

  async forgotPassword(email: string) {
    const user = await prisma.user.findUnique({ where: { email } });
    if (user) {
      const raw = await issueToken(user.id, "PASSWORD_RESET", RESET_TTL);
      void safeSend(() => sendPasswordResetEmail(user.email, user.name, raw));
    }
  },

  async resetPassword(rawToken: string, newPassword: string) {
    const userId = await consumeToken(rawToken, "PASSWORD_RESET");
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      prisma.user.updateMany({
        where: { id: userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      }),
      prisma.token.deleteMany({ where: { userId, type: "PASSWORD_RESET" } }),
      prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  },

  async getMe(userId: string) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user)
      throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
    return toPublicUser(user);
  },
};
