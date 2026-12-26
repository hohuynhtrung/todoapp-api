import type { Request } from "express";
import type {
  Prisma,
  Report,
  ReportStatus,
} from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { ListReportsQuery } from "../validators/admin.validator.js";
import { auditService, type AuditActor } from "./audit.service.js";
import { contentService } from "./content.service.js";

export type ReportCategory =
  | "spam"
  | "abuse"
  | "inappropriate"
  | "illegal"
  | "other";
type Kind = "task" | "project";
type Outcome = "hide" | "delete" | "dismiss" | "resolve";
type Reporter = { id: string; name: string };
export type Target = {
  kind: Kind;
  taskId: string | null;
  projectId: string | null;
  title: string;
  ownerId: string;
  ownerName: string;
};

const DAILY_LIMIT = 20;
const ACTIVE: ReportStatus[] = ["OPEN", "IN_REVIEW"];
const STATUS_OUT: Record<ReportStatus, string> = {
  OPEN: "open",
  IN_REVIEW: "in_review",
  RESOLVED: "resolved",
  DISMISSED: "dismissed",
};
const STATUS_IN: Record<string, ReportStatus> = {
  open: "OPEN",
  in_review: "IN_REVIEW",
  resolved: "RESOLVED",
  dismissed: "DISMISSED",
};

const notFound = () =>
  new AppError(404, "REPORT_NOT_FOUND", "Không tìm thấy báo cáo");
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
const labelOf = (kind: Kind, title: string, owner: string) =>
  `${kind} “${title}” of ${owner}`;

// "Cùng một mục": báo cáo task theo taskId, báo cáo project theo projectId (và không có taskId)
const scopeOf = (r: {
  taskId: string | null;
  projectId: string | null;
}): Prisma.ReportWhereInput =>
  r.taskId ? { taskId: r.taskId } : { projectId: r.projectId, taskId: null };

async function resolveTarget(kind: Kind, id: string): Promise<Target> {
  if (kind === "task") {
    const task = await prisma.task.findUnique({
      where: { id },
      select: { id: true, title: true, userId: true, projectId: true },
    });
    if (!task)
      throw new AppError(404, "CONTENT_NOT_FOUND", "Không tìm thấy nội dung");
    const owner = await prisma.user.findUnique({
      where: { id: task.userId },
      select: { name: true },
    });
    return {
      kind,
      taskId: task.id,
      projectId: task.projectId,
      title: task.title,
      ownerId: task.userId,
      ownerName: owner?.name ?? "Unknown user",
    };
  }
  const project = await prisma.project.findUnique({
    where: { id },
    select: { id: true, name: true, userId: true },
  });
  if (!project)
    throw new AppError(404, "CONTENT_NOT_FOUND", "Không tìm thấy nội dung");
  const owner = await prisma.user.findUnique({
    where: { id: project.userId },
    select: { name: true },
  });
  return {
    kind,
    taskId: null,
    projectId: project.id,
    title: project.name,
    ownerId: project.userId,
    ownerName: owner?.name ?? "Unknown user",
  };
}

// Tạo báo cáo (dùng chung cho người dùng và nhân viên)
async function create(
  target: Target,
  reporter: Reporter,
  source: "USER" | "STAFF",
  input: { category: ReportCategory; details: string },
  actor: AuditActor,
  req: Request,
) {
  const duplicate = await prisma.report.findFirst({
    where: {
      reporterId: reporter.id,
      status: { in: ACTIVE },
      ...scopeOf(target),
    },
    select: { id: true },
  });
  if (duplicate)
    throw new AppError(
      409,
      "ALREADY_REPORTED",
      "Bạn đã báo cáo mục này và báo cáo đang được xem xét",
    );

  const today = await prisma.report.count({
    where: {
      reporterId: reporter.id,
      createdAt: { gt: new Date(Date.now() - 86_400_000) },
    },
  });
  if (today >= DAILY_LIMIT) {
    throw new AppError(
      429,
      "TOO_MANY_REQUESTS",
      "Bạn đã gửi quá nhiều báo cáo trong hôm nay",
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.report.create({
      data: {
        kind: target.kind === "task" ? "TASK" : "PROJECT",
        taskId: target.taskId,
        projectId: target.projectId,
        targetTitle: target.title,
        ownerId: target.ownerId,
        ownerName: target.ownerName,
        reporterId: reporter.id,
        reporterName: reporter.name,
        source,
        category: input.category,
        details: input.details,
      },
    });
    await auditService.record(
      {
        action: source === "USER" ? "report.submit" : "report.flag",
        actor,
        target: labelOf(target.kind, target.title, target.ownerName),
        changes: [
          { label: "Category", before: null, after: input.category },
          ...(input.details
            ? [
                {
                  label: "Details",
                  before: null,
                  after: clip(input.details, 200),
                },
              ]
            : []),
        ],
        req,
      },
      tx,
    );
  });
}

// Nhân viên admin gắn cờ một task hoặc project để người có quyền xử lý xem xét
async function flag(
  input: { kind: Kind; id: string; category: ReportCategory; details: string },
  actor: AuditActor,
  req: Request,
) {
  const target = await resolveTarget(input.kind, input.id);
  await create(
    target,
    { id: actor.id ?? "", name: actor.name },
    "STAFF",
    input,
    actor,
    req,
  );
}

// ----- Hàng đợi -----
async function decorate(rows: Report[]) {
  const taskIds = rows.flatMap((r) => (r.taskId ? [r.taskId] : []));
  const projectIds = rows.flatMap((r) =>
    r.kind === "PROJECT" && r.projectId ? [r.projectId] : [],
  );
  const [tasks, projects, mods] = await Promise.all([
    taskIds.length > 0
      ? prisma.task.findMany({
          where: { id: { in: taskIds } },
          select: { id: true },
        })
      : [],
    projectIds.length > 0
      ? prisma.project.findMany({
          where: { id: { in: projectIds } },
          select: { id: true },
        })
      : [],
    taskIds.length > 0 || projectIds.length > 0
      ? prisma.contentModeration.findMany({
          where: {
            restoredAt: null,
            OR: [
              { taskId: { in: taskIds } },
              { projectId: { in: projectIds } },
            ],
          },
          select: { taskId: true, projectId: true },
        })
      : [],
  ]);
  const exists = new Set([...tasks, ...projects].map((x) => x.id));
  const moderated = new Set(
    mods.flatMap((m) =>
      [m.taskId, m.projectId].filter((x): x is string => x !== null),
    ),
  );

  return rows.map((r) => {
    const targetId = r.kind === "TASK" ? r.taskId : r.projectId;
    return {
      id: r.id,
      kind: r.kind === "TASK" ? ("task" as const) : ("project" as const),
      targetId,
      title: r.targetTitle,
      owner: { id: r.ownerId, name: r.ownerName },
      reporter: { id: r.reporterId, name: r.reporterName },
      source: r.source === "USER" ? "user" : "staff",
      category: r.category,
      details: r.details,
      status: STATUS_OUT[r.status],
      assignee: r.assigneeId
        ? { id: r.assigneeId, name: r.assigneeName ?? "" }
        : null,
      resolution: r.resolution,
      createdAt: r.createdAt.toISOString(),
      resolvedAt: r.resolvedAt?.toISOString() ?? null,
      targetExists: targetId !== null && exists.has(targetId),
      targetModerated: targetId !== null && moderated.has(targetId),
    };
  });
}

async function list(q: ListReportsQuery) {
  const where: Prisma.ReportWhereInput = {
    ...(q.status === "active"
      ? { status: { in: ACTIVE } }
      : q.status !== "all"
        ? { status: STATUS_IN[q.status] }
        : {}),
    ...(q.category ? { category: q.category } : {}),
    ...(q.source ? { source: q.source === "user" ? "USER" : "STAFF" } : {}),
    ...(q.q
      ? {
          OR: [
            { targetTitle: { contains: q.q, mode: "insensitive" } },
            { ownerName: { contains: q.q, mode: "insensitive" } },
            { reporterName: { contains: q.q, mode: "insensitive" } },
            { details: { contains: q.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const dir = q.sort === "newest" ? "desc" : "asc";

  const [total, rows, groups] = await Promise.all([
    prisma.report.count({ where }),
    prisma.report.findMany({
      where,
      orderBy: [{ createdAt: dir }, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
    prisma.report.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  const count = (s: ReportStatus) =>
    groups.find((g) => g.status === s)?._count._all ?? 0;
  const counts = {
    open: count("OPEN"),
    in_review: count("IN_REVIEW"),
    resolved: count("RESOLVED"),
    dismissed: count("DISMISSED"),
  };
  return {
    items: await decorate(rows),
    total,
    page: q.page,
    pageSize: q.pageSize,
    counts: { ...counts, active: counts.open + counts.in_review },
  };
}

// Chi tiết kèm nội dung bị báo cáo (xem nội dung riêng tư nên được ghi nhật ký như khi mở ở trang Content)
async function get(id: string, actor: AuditActor, req: Request) {
  const report = await prisma.report.findUnique({ where: { id } });
  if (!report) throw notFound();
  const [item] = await decorate([report]);

  let content = null;
  if (item.targetExists && item.targetId) {
    content =
      report.kind === "TASK"
        ? await contentService.getTask(item.targetId, actor, req)
        : await contentService.getProject(item.targetId, actor, req);
  }
  const relatedCount = await prisma.report.count({
    where: { id: { not: id }, ...scopeOf(report) },
  });
  return { ...item, relatedCount, content };
}

// ----- Xử lý -----
async function claim(id: string, actor: AuditActor, req: Request) {
  const report = await prisma.report.findUnique({ where: { id } });
  if (!report) throw notFound();
  if (!ACTIVE.includes(report.status))
    throw new AppError(409, "ALREADY_CLOSED", "Báo cáo này đã được xử lý");
  if (report.assigneeId && report.assigneeId !== actor.id) {
    throw new AppError(
      409,
      "ALREADY_ASSIGNED",
      `Báo cáo đang do ${report.assigneeName} xem xét`,
    );
  }
  if (report.assigneeId === actor.id) return;

  await prisma.$transaction(async (tx) => {
    await tx.report.update({
      where: { id },
      data: {
        status: "IN_REVIEW",
        assigneeId: actor.id,
        assigneeName: actor.name,
      },
    });
    await auditService.record(
      {
        action: "report.claim",
        actor,
        target: labelOf(
          report.kind === "TASK" ? "task" : "project",
          report.targetTitle,
          report.ownerName,
        ),
        req,
      },
      tx,
    );
  });
}

const OUTCOME_TEXT: Record<Outcome, string> = {
  hide: "Content hidden",
  delete: "Content deleted",
  dismiss: "Dismissed: no violation",
  resolve: "Resolved",
};
const REPORTER_NOTICE: Record<Outcome, string> = {
  hide: "We reviewed it and took action on the content you reported.",
  delete: "We reviewed it and took action on the content you reported.",
  dismiss: "We reviewed your report and didn’t find a violation of our rules.",
  resolve: "We reviewed your report and closed it.",
};

async function resolve(
  id: string,
  outcome: Outcome,
  note: string,
  actor: AuditActor,
  req: Request,
) {
  const report = await prisma.report.findUnique({ where: { id } });
  if (!report) throw notFound();
  if (!ACTIVE.includes(report.status))
    throw new AppError(409, "ALREADY_CLOSED", "Báo cáo này đã được xử lý");

  const kind: Kind = report.kind === "TASK" ? "task" : "project";
  const targetId = report.taskId ?? report.projectId;
  const touchesContent = outcome === "hide" || outcome === "delete";

  if (touchesContent && targetId) {
    try {
      // Dùng đúng luồng của phần quản lý nội dung: thông báo cho chủ sở hữu, ghi nhật ký content.*
      await contentService.moderate(
        kind,
        outcome === "hide" ? "redact" : "delete",
        targetId,
        note,
        actor,
        req,
      );
    } catch (err) {
      // Đã bị ẩn hoặc đã bị xóa từ trước: mục đích đã đạt nên vẫn đóng báo cáo
      const done =
        err instanceof AppError &&
        (err.code === "ALREADY_REDACTED" || err.code === "CONTENT_NOT_FOUND");
      if (!done) throw err;
    }
  }

  // Ẩn hoặc xóa xong thì đóng luôn các báo cáo khác về cùng mục (xóa project thì gồm cả task trong đó)
  const scope: Prisma.ReportWhereInput =
    report.kind === "PROJECT" && outcome === "delete"
      ? { projectId: report.projectId }
      : scopeOf(report);
  const others = touchesContent
    ? await prisma.report.findMany({
        where: { id: { not: id }, status: { in: ACTIVE }, ...scope },
      })
    : [];

  const status: ReportStatus = outcome === "dismiss" ? "DISMISSED" : "RESOLVED";
  const resolution = note
    ? `${OUTCOME_TEXT[outcome]}: ${note}`
    : OUTCOME_TEXT[outcome];
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.report.update({
      where: { id },
      data: {
        status,
        resolution,
        resolvedAt: now,
        assigneeId: report.assigneeId ?? actor.id,
        assigneeName: report.assigneeName ?? actor.name,
      },
    });
    if (others.length > 0) {
      await tx.report.updateMany({
        where: { id: { in: others.map((o) => o.id) } },
        data: {
          status: "RESOLVED",
          resolvedAt: now,
          resolution: `Closed together with another report: content ${outcome === "hide" ? "hidden" : "deleted"}`,
        },
      });
    }

    // Người dùng đã báo cáo nhận thông báo kết quả (nhân viên gắn cờ thì không cần)
    const notices = [report, ...others]
      .filter((r) => r.source === "USER")
      .map((r) => ({
        userId: r.reporterId,
        kind: "report",
        title: "Thanks for your report",
        body: REPORTER_NOTICE[outcome],
        dedupeKey: `report:${r.id}:${status}`,
      }));
    if (notices.length > 0)
      await tx.notification.createMany({ data: notices, skipDuplicates: true });

    await auditService.record(
      {
        action: outcome === "dismiss" ? "report.dismiss" : "report.resolve",
        actor,
        target: labelOf(kind, report.targetTitle, report.ownerName),
        changes: [
          { label: "Outcome", before: null, after: resolution },
          ...(others.length > 0
            ? [
                {
                  label: "Also closed",
                  before: null,
                  after: `${others.length} more reports`,
                },
              ]
            : []),
        ],
        req,
      },
      tx,
    );
  });
}

export const reportService = {
  resolveTarget,
  create,
  flag,
  list,
  get,
  claim,
  resolve,
};
