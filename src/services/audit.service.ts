import type { Request } from "express";
import type { AuditLog, Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { toCsv } from "../utils/csv.js";
import { describeDevice } from "../utils/device.js";
import type { ListAuditQuery } from "../validators/admin.validator.js";

export type AuditChange = {
  label: string;
  before: string | null;
  after: string | null;
};
export type AuditActor = {
  id: string | null;
  name: string;
  email: string | null;
};
export const SYSTEM_ACTOR: AuditActor = {
  id: null,
  name: "System",
  email: null,
};

type Db = Pick<Prisma.TransactionClient, "auditLog">;

export const actorOf = (req: Request): AuditActor => ({
  id: req.admin!.userId,
  name: req.admin!.name,
  email: req.admin!.email,
});

const toPublic = (row: AuditLog) => ({
  id: row.id,
  at: row.at.toISOString(),
  actor: { name: row.actorName, email: row.actorEmail },
  action: row.action,
  target: row.target,
  changes: row.changes as AuditChange[],
  ip: row.ip,
  device: row.device,
  location: row.location,
});

async function record(
  input: {
    action: string;
    actor: AuditActor;
    target?: string | null;
    changes?: AuditChange[];
    req?: Request;
  },
  db: Db = prisma, // truyền `tx` để ghi cùng transaction với thao tác chính
) {
  const { action, actor, target = null, changes = [], req } = input;
  await db.auditLog.create({
    data: {
      action,
      actorId: actor.id,
      actorName: actor.name,
      actorEmail: actor.email,
      target,
      changes: changes as unknown as Prisma.InputJsonValue,
      ip: req?.ip ?? "internal",
      device: req ? describeDevice(req.get("user-agent")) : "System job",
    },
  });
}

// Ngày YYYY-MM-DD theo giờ của người dùng -> khoảng thời gian UTC
function dayRange(
  from: string | undefined,
  to: string | undefined,
  tzOffset: number,
) {
  if (!from && !to) return null;
  const startOf = (day: string) => {
    const [y, m, d] = day.split("-").map(Number);
    return Date.UTC(y, m - 1, d) + tzOffset * 60_000;
  };
  const range: { gte?: Date; lte?: Date } = {};
  if (from) range.gte = new Date(startOf(from));
  if (to) range.lte = new Date(startOf(to) + 86_400_000 - 1);
  return range;
}

function buildWhere(q: ListAuditQuery): Prisma.AuditLogWhereInput {
  const and: Prisma.AuditLogWhereInput[] = [];
  if (q.category) and.push({ action: { startsWith: `${q.category}.` } });
  if (q.actor)
    and.push(q.actor === "system" ? { actorId: null } : { actorId: q.actor });
  const range = dayRange(q.from, q.to, q.tzOffset);
  if (range) and.push({ at: range });
  if (q.q) {
    and.push({
      OR: [
        { actorName: { contains: q.q, mode: "insensitive" } },
        { actorEmail: { contains: q.q, mode: "insensitive" } },
        { target: { contains: q.q, mode: "insensitive" } },
        { action: { contains: q.q, mode: "insensitive" } },
        { ip: { contains: q.q } },
      ],
    });
  }
  return and.length > 0 ? { AND: and } : {};
}

async function list(q: ListAuditQuery) {
  const where = buildWhere(q);
  const dir = q.order === "newest" ? "desc" : "asc";
  const [total, rows] = await prisma.$transaction([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: [{ at: dir }, { id: dir }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return {
    items: rows.map(toPublic),
    total,
    page: q.page,
    pageSize: q.pageSize,
  };
}

// Người thực hiện đã từng xuất hiện trong nhật ký (cho ô lọc)
async function listActors() {
  const rows = await prisma.auditLog.groupBy({
    by: ["actorId", "actorName"],
    orderBy: { actorName: "asc" },
  });
  const seen = new Set<string>();
  return rows
    .map((r) => ({ id: r.actorId ?? "system", name: r.actorName }))
    .filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true)));
}

async function exportCsv(q: ListAuditQuery) {
  const rows = await prisma.auditLog.findMany({
    where: buildWhere(q),
    orderBy: [{ at: q.order === "newest" ? "desc" : "asc" }, { id: "asc" }],
    take: 10_000,
  });
  const header = [
    "Time (ISO)",
    "Actor",
    "Actor email",
    "Action",
    "Target",
    "IP address",
    "Device",
    "Changes",
  ];
  const body = rows.map((r) => [
    r.at.toISOString(),
    r.actorName,
    r.actorEmail ?? "",
    r.action,
    r.target ?? "",
    r.ip,
    r.device,
    (r.changes as AuditChange[])
      .map((c) => `${c.label}: ${c.before ?? "-"} -> ${c.after ?? "-"}`)
      .join("; "),
  ]);
  return toCsv([header, ...body]);
}

export const auditService = { record, list, listActors, exportCsv, toPublic };
