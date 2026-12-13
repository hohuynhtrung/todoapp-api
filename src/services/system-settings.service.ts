import type { Request } from "express";
import type { SystemSetting } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { UpdateSettingsInput } from "../validators/admin.validator.js";
import {
  auditService,
  type AuditActor,
  type AuditChange,
} from "./audit.service.js";

export type PublicSettings = Omit<SystemSetting, "id" | "updatedAt">;

const LABELS: Record<keyof PublicSettings, string> = {
  passwordMinLength: "Minimum password length",
  passwordRequireNumber: "Require a number in passwords",
  passwordRequireSymbol: "Require a symbol in passwords",
  requireTwoFactorForAdmins: "Require two-factor authentication",
  sessionTimeoutMinutes: "Session timeout",
  maxFailedSignIns: "Lock account after failed sign-ins",
};

function minutes(m: number) {
  if (m % 1440 === 0) return m === 1440 ? "1 day" : `${m / 1440} days`;
  if (m % 60 === 0) return m === 60 ? "1 hour" : `${m / 60} hours`;
  return `${m} minutes`;
}

function describe(key: keyof PublicSettings, value: number | boolean) {
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (key === "passwordMinLength") return `${value} characters`;
  if (key === "sessionTimeoutMinutes") return minutes(value);
  if (key === "maxFailedSignIns") return `${value} attempts`;
  return String(value);
}

const toPublic = (s: SystemSetting): PublicSettings => ({
  passwordMinLength: s.passwordMinLength,
  passwordRequireNumber: s.passwordRequireNumber,
  passwordRequireSymbol: s.passwordRequireSymbol,
  requireTwoFactorForAdmins: s.requireTwoFactorForAdmins,
  sessionTimeoutMinutes: s.sessionTimeoutMinutes,
  maxFailedSignIns: s.maxFailedSignIns,
});

// Luôn có đúng một dòng cài đặt (tự tạo với giá trị mặc định nếu chưa có)
async function get() {
  return prisma.systemSetting.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1 },
  });
}

async function update(
  patch: UpdateSettingsInput,
  actor: AuditActor,
  req: Request,
) {
  const before = await get();
  const data: Partial<PublicSettings> = {};
  const changes: AuditChange[] = [];

  for (const key of Object.keys(patch) as (keyof PublicSettings)[]) {
    const next = patch[key];
    if (next === undefined || next === before[key]) continue;
    (data as Record<string, number | boolean>)[key] = next;
    changes.push({
      label: LABELS[key],
      before: describe(key, before[key]),
      after: describe(key, next),
    });
  }
  if (changes.length === 0) return toPublic(before);

  const after = await prisma.$transaction(async (tx) => {
    const updated = await tx.systemSetting.update({ where: { id: 1 }, data });
    await auditService.record(
      { action: "settings.update", actor, changes, req },
      tx,
    );
    return updated;
  });
  return toPublic(after);
}

// Kiểm tra mật khẩu mới theo chính sách hiện hành
function assertPasswordPolicy(
  password: string,
  policy: Pick<
    SystemSetting,
    "passwordMinLength" | "passwordRequireNumber" | "passwordRequireSymbol"
  >,
) {
  const problems: string[] = [];
  if (password.length < policy.passwordMinLength)
    problems.push(`ít nhất ${policy.passwordMinLength} ký tự`);
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password))
    problems.push("có cả chữ hoa và chữ thường");
  if (policy.passwordRequireNumber && !/\d/.test(password))
    problems.push("có ít nhất một chữ số");
  if (policy.passwordRequireSymbol && !/[^A-Za-z0-9]/.test(password))
    problems.push("có ít nhất một ký hiệu");
  if (problems.length > 0) {
    throw new AppError(
      400,
      "WEAK_PASSWORD",
      `Mật khẩu phải ${problems.join(", ")}`,
    );
  }
}

export const systemSettingsService = {
  get,
  update,
  toPublic,
  assertPasswordPolicy,
};
