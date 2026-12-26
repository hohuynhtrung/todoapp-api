import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { auditService } from "./audit.service.js";

const DAY = 86_400_000;
// "Người dùng có quyền vào admin console" = vai trò có ít nhất một quyền
const ADMIN_ROLE: Prisma.UserWhereInput = {
  role: { is: { permissions: { isEmpty: false } } },
};

// Phần trăm thay đổi so với kỳ trước (null nếu kỳ trước bằng 0)
const pct = (current: number, previous: number) =>
  previous === 0
    ? null
    : Math.round(((current - previous) / previous) * 1000) / 10;

// Ngày theo giờ của người dùng (tzOffset = new Date().getTimezoneOffset())
const dayKey = (date: Date, tzOffset: number) =>
  new Date(date.getTime() - tzOffset * 60_000).toISOString().slice(0, 10);

async function get(tzOffset: number) {
  const now = new Date();
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const dayAgo = new Date(now.getTime() - DAY);
  const twoDaysAgo = new Date(now.getTime() - 2 * DAY);

  const [
    totalUsers,
    usersWeekAgo,
    activeSessions,
    adminCount,
    failed24h,
    failedPrev24h,
    roleGroups,
    roles,
    signInEvents,
    recent,
    withoutTwoFactor,
    pendingTooLong,
    locked,
    openReports,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { lt: weekAgo } } }),
    prisma.refreshToken.count({
      where: { revokedAt: null, expiresAt: { gt: now } },
    }),
    prisma.user.count({ where: ADMIN_ROLE }),
    prisma.auditLog.count({
      where: { action: "security.sign_in_failed", at: { gte: dayAgo } },
    }),
    prisma.auditLog.count({
      where: {
        action: "security.sign_in_failed",
        at: { gte: twoDaysAgo, lt: dayAgo },
      },
    }),
    prisma.user.groupBy({ by: ["roleId"], _count: { _all: true } }),
    prisma.role.findMany({
      select: { id: true, name: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    prisma.auditLog.findMany({
      where: {
        at: { gte: new Date(now.getTime() - 8 * DAY) },
        action: { in: ["security.sign_in", "security.sign_in_failed"] },
      },
      select: { at: true, action: true },
    }),
    prisma.auditLog.findMany({ orderBy: { at: "desc" }, take: 6 }),
    prisma.user.count({
      where: { ...ADMIN_ROLE, lockedAt: null, twoFactorEnabledAt: null },
    }),
    prisma.user.count({
      where: {
        lockedAt: null,
        emailVerifiedAt: null,
        createdAt: { lt: weekAgo },
      },
    }),
    prisma.user.count({ where: { lockedAt: { not: null } } }),
    prisma.report.count({ where: { status: "OPEN" } }),
  ]);

  // Lượt đăng nhập 7 ngày gần nhất, gom theo ngày của người dùng
  const days = Array.from({ length: 7 }, (_, i) =>
    dayKey(new Date(now.getTime() - (6 - i) * DAY), tzOffset),
  );
  const buckets = new Map(days.map((d) => [d, { success: 0, failed: 0 }]));
  for (const e of signInEvents) {
    const bucket = buckets.get(dayKey(e.at, tzOffset));
    if (!bucket) continue;
    if (e.action === "security.sign_in") bucket.success += 1;
    else bucket.failed += 1;
  }
  const signIns = days.map((d) => ({
    day: new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", {
      weekday: "short",
      timeZone: "UTC",
    }),
    ...buckets.get(d)!,
  }));

  const counts = new Map(roleGroups.map((g) => [g.roleId, g._count._all]));
  const roleDistribution = roles.map((r) => ({
    role: r.id,
    name: r.name,
    count: counts.get(r.id) ?? 0,
  }));

  const attention = [
    {
      id: "no-2fa",
      tone: "danger",
      count: withoutTwoFactor,
      text: "admins don’t have two-factor authentication",
    },
    {
      id: "pending",
      tone: "warning",
      count: pendingTooLong,
      text: "invitations are pending for more than 7 days",
    },
    { id: "locked", tone: "info", count: locked, text: "accounts are locked" },
    {
      id: "reports",
      tone: "warning",
      count: openReports,
      text: "reports are waiting for review",
    },
  ].filter((a) => a.count > 0);

  return {
    stats: {
      totalUsers: {
        value: totalUsers,
        deltaPct: pct(totalUsers, usersWeekAgo),
      },
      activeSessions: { value: activeSessions, deltaPct: null },
      admins: { value: adminCount, deltaPct: null },
      failedSignIns24h: {
        value: failed24h,
        deltaPct: pct(failed24h, failedPrev24h),
      },
    },
    signIns,
    roleDistribution,
    recentActivity: recent.map(auditService.toPublic),
    attention,
  };
}

export const adminDashboardService = { get };
