import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Request } from "express";
import { SUPER_ADMIN_ROLE_ID } from "../config/permissions.js";
import { env } from "../config/env.js";
import type { Prisma, User } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { generateRawToken, hashToken } from "../utils/token.js";
import type { ListUsersQuery } from "../validators/admin.validator.js";
import { sendInvitationEmail } from "./mail.service.js";
import { auditService, type AuditActor } from "./audit.service.js";

type UserRow = Pick<
  User,
  | "id"
  | "name"
  | "email"
  | "roleId"
  | "lockedAt"
  | "emailVerifiedAt"
  | "twoFactorEnabledAt"
  | "lastSignInAt"
  | "createdAt"
>;
type Status = "active" | "pending" | "locked";

const STATUS_LABEL: Record<Status, string> = {
  active: "Active",
  pending: "Pending",
  locked: "Locked",
};
const INVITE_TTL_MS = 7 * 86_400_000;

const statusOf = (u: Pick<UserRow, "lockedAt" | "emailVerifiedAt">): Status =>
  u.lockedAt ? "locked" : u.emailVerifiedAt ? "active" : "pending";

export const toAdminUser = (u: UserRow) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  role: u.roleId,
  status: statusOf(u),
  twoFactor: u.twoFactorEnabledAt !== null,
  lastSignInAt: u.lastSignInAt?.toISOString() ?? null,
  createdAt: u.createdAt.toISOString(),
});

// Gửi thư lỗi không được làm hỏng thao tác chính (có thể gửi lại sau)
async function safeSend(task: () => Promise<void>) {
  try {
    await task();
  } catch (e) {
    console.error("[mail] gửi thất bại:", e);
  }
}

async function list(q: ListUsersQuery) {
  const where: Prisma.UserWhereInput = {
    ...(q.role ? { roleId: q.role } : {}),
    ...(q.status === "locked"
      ? { lockedAt: { not: null } }
      : q.status === "pending"
        ? { lockedAt: null, emailVerifiedAt: null }
        : q.status === "active"
          ? { lockedAt: null, emailVerifiedAt: { not: null } }
          : {}),
    ...(q.q
      ? {
          OR: [
            { name: { contains: q.q, mode: "insensitive" } },
            { email: { contains: q.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.UserOrderByWithRelationInput =
    q.sort === "name"
      ? { name: q.order }
      : { lastSignInAt: { sort: q.order, nulls: "last" } };

  const [total, rows] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: [orderBy, { id: "asc" }], // thêm id để thứ tự ổn định khi phân trang
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return {
    items: rows.map(toAdminUser),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

async function get(id: string) {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  return toAdminUser(user);
}

// Mời người dùng: tạo tài khoản chờ kích hoạt, gửi email có link đặt mật khẩu (dùng chung trang đặt lại mật khẩu của Todoapp)
async function invite(
  email: string,
  roleId: string,
  actor: AuditActor,
  req: Request,
) {
  const role = await prisma.role.findUnique({ where: { id: roleId } });
  if (!role)
    throw new AppError(404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò");
  if (role.id === SUPER_ADMIN_ROLE_ID) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Không thể mời trực tiếp làm Super admin",
    );
  }
  if (await prisma.user.findUnique({ where: { email } })) {
    throw new AppError(409, "EMAIL_TAKEN", "Email này đã có tài khoản");
  }

  const rawToken = generateRawToken();
  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        name: email.split("@")[0],
        email,
        roleId,
        // Mật khẩu ngẫu nhiên không ai biết: người được mời phải tự đặt qua link trong email
        passwordHash: await bcrypt.hash(randomBytes(32).toString("hex"), 10),
      },
    });
    await tx.token.create({
      data: {
        userId: created.id,
        type: "PASSWORD_RESET",
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    });
    await auditService.record(
      {
        action: "user.invite",
        actor,
        target: email,
        changes: [{ label: "Role", before: null, after: role.name }],
        req,
      },
      tx,
    );
    return created;
  });

  const link = `${env.CLIENT_URL}/auth/reset-password?token=${rawToken}`;
  await safeSend(() => sendInvitationEmail(email, actor.name, role.name, link));
  return toAdminUser(user);
}

async function resendInvite(id: string, actor: AuditActor) {
  const user = await prisma.user.findUnique({
    where: { id },
    include: { role: true },
  });
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  if (statusOf(user) !== "pending") {
    throw new AppError(
      409,
      "NOT_PENDING",
      "Chỉ gửi lại lời mời cho tài khoản đang chờ kích hoạt",
    );
  }

  const rawToken = generateRawToken();
  await prisma.$transaction([
    prisma.token.deleteMany({ where: { userId: id, type: "PASSWORD_RESET" } }),
    prisma.token.create({
      data: {
        userId: id,
        type: "PASSWORD_RESET",
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      },
    }),
  ]);
  const link = `${env.CLIENT_URL}/auth/reset-password?token=${rawToken}`;
  await safeSend(() =>
    sendInvitationEmail(
      user.email,
      actor.name,
      user.role?.name ?? "Member",
      link,
    ),
  );
}

async function changeRole(
  id: string,
  roleId: string,
  actor: AuditActor,
  req: Request,
) {
  const [user, role] = await Promise.all([
    prisma.user.findUnique({ where: { id }, include: { role: true } }),
    prisma.role.findUnique({ where: { id: roleId } }),
  ]);
  if (!user)
    throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  if (!role)
    throw new AppError(404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò");
  if (user.roleId === SUPER_ADMIN_ROLE_ID) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Không thể đổi vai trò của Super admin",
    );
  }
  if (user.id === actor.id)
    throw new AppError(
      403,
      "FORBIDDEN",
      "Bạn không thể đổi vai trò của chính mình",
    );
  if (role.id === SUPER_ADMIN_ROLE_ID) {
    throw new AppError(
      403,
      "FORBIDDEN",
      "Không thể gán vai trò Super admin từ giao diện",
    );
  }
  if (user.roleId === role.id) return toAdminUser(user);

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.user.update({ where: { id }, data: { roleId } });
    await auditService.record(
      {
        action: "user.role_change",
        actor,
        target: user.name,
        changes: [
          {
            label: "Role",
            before: user.role?.name ?? user.roleId,
            after: role.name,
          },
        ],
        req,
      },
      tx,
    );
    return result;
  });
  return toAdminUser(updated);
}

// Lọc ra những người được phép thao tác hàng loạt; lý do bỏ qua được trả về cho giao diện
async function pickTargets(ids: string[], actor: AuditActor) {
  const unique = [...new Set(ids)];
  const users = await prisma.user.findMany({ where: { id: { in: unique } } });
  const byId = new Map(users.map((u) => [u.id, u]));
  const targets: User[] = [];
  const skipped: { id: string; reason: string }[] = [];

  for (const id of unique) {
    const user = byId.get(id);
    if (!user) skipped.push({ id, reason: "User not found" });
    else if (user.roleId === SUPER_ADMIN_ROLE_ID) {
      skipped.push({ id, reason: "Super admins can’t be locked or deleted" });
    } else if (user.id === actor.id)
      skipped.push({ id, reason: "You can’t change your own account" });
    else targets.push(user);
  }
  return { targets, skipped };
}

async function lock(ids: string[], actor: AuditActor, req: Request) {
  const picked = await pickTargets(ids, actor);
  const skipped = [...picked.skipped];
  const targets = picked.targets.filter((u) => {
    if (u.lockedAt) skipped.push({ id: u.id, reason: "Already locked" });
    return !u.lockedAt;
  });
  if (targets.length === 0) return { done: [] as string[], skipped };

  const targetIds = targets.map((u) => u.id);
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.user.updateMany({
      where: { id: { in: targetIds } },
      data: { lockedAt: now },
    });
    // Khóa là đăng xuất ngay khỏi mọi nơi: cả admin console lẫn ứng dụng Todoist
    await tx.adminSession.updateMany({
      where: { userId: { in: targetIds }, revokedAt: null },
      data: { revokedAt: now },
    });
    await tx.refreshToken.updateMany({
      where: { userId: { in: targetIds }, revokedAt: null },
      data: { revokedAt: now },
    });
    for (const u of targets) {
      await auditService.record(
        {
          action: "user.lock",
          actor,
          target: u.name,
          changes: [
            {
              label: "Status",
              before: STATUS_LABEL[statusOf(u)],
              after: "Locked",
            },
          ],
          req,
        },
        tx,
      );
    }
  });
  return { done: targetIds, skipped };
}

async function unlock(ids: string[], actor: AuditActor, req: Request) {
  const picked = await pickTargets(ids, actor);
  const skipped = [...picked.skipped];
  const targets = picked.targets.filter((u) => {
    if (!u.lockedAt) skipped.push({ id: u.id, reason: "Not locked" });
    return u.lockedAt !== null;
  });
  if (targets.length === 0) return { done: [] as string[], skipped };

  const targetIds = targets.map((u) => u.id);
  await prisma.$transaction(async (tx) => {
    await tx.user.updateMany({
      where: { id: { in: targetIds } },
      data: { lockedAt: null, failedSignIns: 0 },
    });
    for (const u of targets) {
      await auditService.record(
        {
          action: "user.unlock",
          actor,
          target: u.name,
          changes: [
            {
              label: "Status",
              before: "Locked",
              after: u.emailVerifiedAt ? "Active" : "Pending",
            },
          ],
          req,
        },
        tx,
      );
    }
  });
  return { done: targetIds, skipped };
}

async function remove(ids: string[], actor: AuditActor, req: Request) {
  const { targets, skipped } = await pickTargets(ids, actor);
  if (targets.length === 0) return { done: [] as string[], skipped };

  const roles = await prisma.role.findMany({
    select: { id: true, name: true },
  });
  const roleName = new Map(roles.map((r) => [r.id, r.name]));
  const targetIds = targets.map((u) => u.id);

  await prisma.$transaction(async (tx) => {
    // Dữ liệu của người dùng (task, project...) và phiên đăng nhập bị xóa theo nhờ onDelete: Cascade
    await tx.user.deleteMany({ where: { id: { in: targetIds } } });
    for (const u of targets) {
      await auditService.record(
        {
          action: "user.delete",
          actor,
          target: u.name,
          changes: [
            { label: "Email", before: u.email, after: null },
            {
              label: "Role",
              before: roleName.get(u.roleId ?? "") ?? u.roleId,
              after: null,
            },
          ],
          req,
        },
        tx,
      );
    }
  });
  return { done: targetIds, skipped };
}

export const adminUserService = {
  list,
  get,
  invite,
  resendInvite,
  changeRole,
  lock,
  unlock,
  remove,
};
