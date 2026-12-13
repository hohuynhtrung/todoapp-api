import bcrypt from "bcryptjs";
import {
  ALL_PERMISSION_KEYS,
  DEFAULT_ROLE_ID,
  SUPER_ADMIN_ROLE_ID,
} from "../src/config/permissions.js";
import { prisma } from "../src/lib/prisma.js";

const ROLES = [
  {
    id: "super_admin",
    name: "Super admin",
    color: "brand",
    isSystem: true,
    description: "Full access to everything, including managing other admins.",
    permissions: ALL_PERMISSION_KEYS,
  },
  {
    id: "admin",
    name: "Admin",
    color: "warning",
    isSystem: true,
    description:
      "Can manage users, roles and settings, but not other super admins.",
    permissions: ALL_PERMISSION_KEYS.filter((k) => k !== "settings:manage"),
  },
  {
    id: "moderator",
    name: "Moderator",
    color: "info",
    isSystem: true,
    description: "Can review content and manage regular members.",
    permissions: [
      "users:view",
      "users:lock",
      "audit:view",
      "content:view",
      "content:moderate",
    ],
  },
  {
    id: "member",
    name: "Member",
    color: "success",
    isSystem: true,
    description: "Standard access to their own tasks and projects.",
    permissions: [],
  },
  {
    id: "guest",
    name: "Guest",
    color: "neutral",
    isSystem: true,
    description: "Read-only access to items shared with them.",
    permissions: [],
  },
  {
    id: "auditor",
    name: "Auditor",
    color: "violet",
    isSystem: false,
    description:
      "Read-only access to users and audit logs for compliance reviews.",
    permissions: [
      "users:view",
      "roles:view",
      "audit:view",
      "audit:export",
      "content:view",
    ],
  },
];

async function main() {
  // Chạy lại nhiều lần vẫn an toàn: không ghi đè quyền mà bạn đã chỉnh trong giao diện
  for (const role of ROLES) {
    await prisma.role.upsert({
      where: { id: role.id },
      update: {},
      create: role,
    });
  }
  // Riêng Super admin luôn có đủ quyền, kể cả khi sau này thêm quyền mới vào danh mục
  await prisma.role.update({
    where: { id: SUPER_ADMIN_ROLE_ID },
    data: { permissions: ALL_PERMISSION_KEYS },
  });

  await prisma.systemSetting.upsert({
    where: { id: 1 },
    update: {},
    create: { id: 1 },
  });

  // Người dùng cũ chưa có vai trò thì là Member
  const filled =
    await prisma.$executeRaw`UPDATE users SET role_id = ${DEFAULT_ROLE_ID} WHERE role_id IS NULL`;
  console.log(`Đã gán vai trò Member cho ${filled} người dùng.`);

  // Cấp quyền Super admin cho một tài khoản (có sẵn thì nâng quyền, chưa có thì tạo nếu có SEED_ADMIN_PASSWORD)
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  if (adminEmail) {
    const existing = await prisma.user.findUnique({
      where: { email: adminEmail },
    });
    if (existing) {
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          roleId: SUPER_ADMIN_ROLE_ID,
          emailVerifiedAt: existing.emailVerifiedAt ?? new Date(),
        },
      });
      console.log(`Đã nâng ${adminEmail} lên Super admin.`);
    } else if (process.env.SEED_ADMIN_PASSWORD) {
      await prisma.user.create({
        data: {
          name: "Super Admin",
          email: adminEmail,
          passwordHash: await bcrypt.hash(process.env.SEED_ADMIN_PASSWORD, 12),
          emailVerifiedAt: new Date(),
          roleId: SUPER_ADMIN_ROLE_ID,
        },
      });
      console.log(`Đã tạo Super admin ${adminEmail}.`);
    } else {
      console.log(
        `Không có tài khoản ${adminEmail}. Thêm SEED_ADMIN_PASSWORD để tạo mới.`,
      );
    }
  }

  // Tài khoản mẫu để thử từng vai trò (KHÔNG chạy ở môi trường thật)
  if (process.env.SEED_DEMO === "true") {
    const password = process.env.SEED_DEMO_PASSWORD ?? "Demo@12345";
    const passwordHash = await bcrypt.hash(password, 10);
    const demo = [
      { name: "Lan Pham", email: "lan.pham@example.com", roleId: "admin" },
      {
        name: "Hoa Nguyen",
        email: "hoa.nguyen@example.com",
        roleId: "moderator",
      },
      { name: "Thanh Hai", email: "thanh.hai@example.com", roleId: "auditor" },
      { name: "Van Khoa", email: "van.khoa@example.com", roleId: "member" },
    ];
    for (const u of demo) {
      await prisma.user.upsert({
        where: { email: u.email },
        update: { roleId: u.roleId, emailVerifiedAt: new Date() },
        create: { ...u, passwordHash, emailVerifiedAt: new Date() },
      });
    }
    console.log(`Đã tạo ${demo.length} tài khoản mẫu, mật khẩu: ${password}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
