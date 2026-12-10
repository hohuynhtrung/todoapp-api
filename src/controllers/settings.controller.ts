import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { sendReminderEmail } from "../services/mail.service.js";
import { AppError } from "../utils/app-error.js";
import { isValidTimeZone } from "../utils/timezone.js";

const ok = (res: Response, data: unknown = null) =>
  res.json({ success: true, data });

const settingsSelect = { timeZone: true, emailReminders: true } as const;

const updateSchema = z
  .object({
    timeZone: z
      .string()
      .min(1)
      .max(64)
      .refine(isValidTimeZone, "Múi giờ không hợp lệ")
      .optional(),
    emailReminders: z.boolean().optional(),
  })
  .refine((v) => v.timeZone !== undefined || v.emailReminders !== undefined, {
    message: "Không có gì để cập nhật",
  });

export const get = async (req: Request, res: Response) => {
  const settings = await prisma.user.findUnique({
    where: { id: req.userId! },
    select: settingsSelect,
  });
  if (!settings)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  ok(res, settings);
};

export const update = async (req: Request, res: Response) => {
  const input = updateSchema.parse(req.body);
  const settings = await prisma.user.update({
    where: { id: req.userId! },
    data: input,
    select: settingsSelect,
  });
  ok(res, settings);
};

// Gửi một email thử tới địa chỉ tài khoản; mỗi người tối đa 1 lần mỗi phút để không bị lạm dụng
const lastTest = new Map<string, number>();
const TEST_COOLDOWN_MS = 60_000;

export const testEmail = async (req: Request, res: Response) => {
  const userId = req.userId!;
  if (Date.now() - (lastTest.get(userId) ?? 0) < TEST_COOLDOWN_MS) {
    throw new AppError(
      429,
      "TOO_MANY_REQUESTS",
      "Vui lòng đợi 1 phút trước khi gửi email thử tiếp",
    );
  }
  lastTest.set(userId, Date.now());

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true },
  });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");

  try {
    await sendReminderEmail(user.email, user.name, [
      {
        title: "Test reminder",
        body: "If you can read this, email reminders are working.",
      },
    ]);
  } catch (err) {
    console.error("[settings] gửi email thử thất bại:", err);
    throw new AppError(
      502,
      "EMAIL_FAILED",
      "Không gửi được email, hãy kiểm tra cấu hình SMTP",
    );
  }
  ok(res);
};
