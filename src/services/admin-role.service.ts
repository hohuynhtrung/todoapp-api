import { randomUUID } from "node:crypto";
import type { Request } from "express";
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_LABELS,
  SUPER_ADMIN_ROLE_ID,
} from "../config/permissions.js";
import type { Role } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import {
  auditService,
  type AuditActor,
  type AuditChange,
} from "./audit.service.js";

type RoleWithCount = Role & { _count: { users: number } };

const toPublic = (r: RoleWithCount) => ({
  id: r.id,
  name: r.name,
  description: r.description,
  color: r.color,
  isSystem: r.isSystem,
  permissions: r.permissions,
  permissionCount: r.permissions.length,
  userCount: r._count.users,
});

const withCount = { _count: { select: { users: true } } } as const;
const labelOf = (key: string) => PERMISSION_LABELS[key] ?? key;
const plural = (n: number, word: string) =>
  `${n} ${n === 1 ? word : `${word}s`}`;

async function ensureNameFree(name: string, exceptId?: string) {
  const taken = await prisma.role.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
  });
  if (taken)
    throw new AppError(409, "ROLE_NAME_TAKEN", "Đã có vai trò trùng tên này");
}

async function list() {
  const rows = await prisma.role.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: withCount,
  });
  return rows.map(toPublic);
}

async function create(
  input: {
    name: string;
    description: string;
    color: string;
    copyFrom: string | null;
  },
  actor: AuditActor,
  req: Request,
) {
  await ensureNameFree(input.name);
  const source = input.copyFrom
    ? await prisma.role.findUnique({ where: { id: input.copyFrom } })
    : null;
  if (input.copyFrom && !source)
    throw new AppError(
      404,
      "ROLE_NOT_FOUND",
      "Không tìm thấy vai trò để sao chép",
    );

  const role = await prisma.$transaction(async (tx) => {
    const created = await tx.role.create({
      data: {
        id: `role-${randomUUID().slice(0, 8)}`,
        name: input.name,
        description: input.description,
        color: input.color,
        permissions: source?.permissions ?? [],
      },
      include: withCount,
    });
    await auditService.record(
      {
        action: "role.create",
        actor,
        target: created.name,
        changes: [
          {
            label: "Permissions",
            before: null,
            after: plural(created.permissions.length, "permission"),
          },
          ...(source
            ? [{ label: "Copied from", before: null, after: source.name }]
            : []),
        ],
        req,
      },
      tx,
    );
    return created;
  });
  return toPublic(role);
}

async function update(
  id: string,
  input: { name: string; description: string; color: string },
  actor: AuditActor,
  req: Request,
) {
  const current = await prisma.role.findUnique({ where: { id } });
  if (!current)
    throw new AppError(404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò");

  const name = current.isSystem ? current.name : input.name; // tên vai trò hệ thống được giữ nguyên
  if (name !== current.name) await ensureNameFree(name, id);

  const changes: AuditChange[] = [];
  if (name !== current.name)
    changes.push({ label: "Name", before: current.name, after: name });
  if (input.description !== current.description) {
    changes.push({
      label: "Description",
      before: current.description || null,
      after: input.description || null,
    });
  }
  if (input.color !== current.color)
    changes.push({ label: "Color", before: current.color, after: input.color });

  const role = await prisma.$transaction(async (tx) => {
    const updated = await tx.role.update({
      where: { id },
      data: { name, description: input.description, color: input.color },
      include: withCount,
    });
    if (changes.length > 0) {
      await auditService.record(
        { action: "role.update", actor, target: updated.name, changes, req },
        tx,
      );
    }
    return updated;
  });
  return toPublic(role);
}

async function remove(id: string, actor: AuditActor, req: Request) {
  const role = await prisma.role.findUnique({
    where: { id },
    include: withCount,
  });
  if (!role)
    throw new AppError(404, "ROLE_NOT_FOUND", "Không tìm thấy vai trò");
  if (role.isSystem)
    throw new AppError(403, "FORBIDDEN", "Không thể xóa vai trò hệ thống");
  if (role._count.users > 0) {
    throw new AppError(
      409,
      "ROLE_IN_USE",
      `Vẫn còn ${role._count.users} người dùng thuộc vai trò này`,
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.role.delete({ where: { id } });
    await auditService.record(
      {
        action: "role.delete",
        actor,
        target: role.name,
        changes: [
          {
            label: "Permissions",
            before: plural(role.permissions.length, "permission"),
            after: null,
          },
        ],
        req,
      },
      tx,
    );
  });
}

// Lưu ma trận quyền: { [roleId]: danh sách quyền mới }. Ghi một sự kiện cho mỗi vai trò thật sự đổi
async function setPermissions(
  changes: Record<string, string[]>,
  actor: AuditActor,
  actorRoleId: string,
  req: Request,
) {
  const ids = Object.keys(changes);
  if (ids.includes(SUPER_ADMIN_ROLE_ID)) {
    throw new AppError(
      400,
      "SUPER_ADMIN_LOCKED",
      "Super admin luôn có đủ mọi quyền",
    );
  }
  const roles = await prisma.role.findMany({ where: { id: { in: ids } } });
  if (roles.length !== ids.length)
    throw new AppError(
      404,
      "ROLE_NOT_FOUND",
      "Không tìm thấy một hoặc nhiều vai trò",
    );

  // Không cho tự gỡ quyền quản lý vai trò khỏi chính vai trò của mình (tránh tự khóa)
  const own = changes[actorRoleId];
  if (own && (!own.includes("roles:view") || !own.includes("roles:manage"))) {
    throw new AppError(
      400,
      "SELF_LOCKOUT",
      "Không thể gỡ quyền quản lý vai trò khỏi vai trò của chính bạn",
    );
  }

  await prisma.$transaction(async (tx) => {
    for (const role of roles) {
      const next = [...new Set(changes[role.id])].filter((k) =>
        ALL_PERMISSION_KEYS.includes(k),
      );
      const added = next.filter((k) => !role.permissions.includes(k));
      const removed = role.permissions.filter((k) => !next.includes(k));
      if (added.length === 0 && removed.length === 0) continue;

      await tx.role.update({
        where: { id: role.id },
        data: { permissions: next },
      });
      const eventChanges: AuditChange[] = [];
      if (added.length > 0) {
        eventChanges.push({
          label: "Granted",
          before: null,
          after: added.map(labelOf).join(", "),
        });
      }
      if (removed.length > 0) {
        eventChanges.push({
          label: "Revoked",
          before: removed.map(labelOf).join(", "),
          after: null,
        });
      }
      await auditService.record(
        {
          action: "permission.update",
          actor,
          target: role.name,
          changes: eventChanges,
          req,
        },
        tx,
      );
    }
  });
  return list();
}

export const adminRoleService = {
  list,
  create,
  update,
  remove,
  setPermissions,
};
