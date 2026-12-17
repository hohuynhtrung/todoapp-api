import type { Request } from "express";
import type { Prisma, Project, Task } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type {
  ListContentProjectsQuery,
  ListContentTasksQuery,
} from "../validators/admin.validator.js";
import { auditService, type AuditActor } from "./audit.service.js";

export const REDACTED_TITLE = "[Removed by moderator]";

type Kind = "task" | "project";
type Action = "redact" | "restore" | "delete";
type Owner = { id: string; name: string; email: string };

const notFound = () =>
  new AppError(404, "CONTENT_NOT_FOUND", "Không tìm thấy nội dung");
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const clip = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;
const unknownOwner = (id: string): Owner => ({
  id,
  name: "Unknown user",
  email: "",
});
const refOf = (kind: Kind, id: string) =>
  kind === "task" ? { taskId: id } : { projectId: id };
// "task “Mua sữa” of Minh Anh": ghép sau động từ trong nhật ký ("Hoa redacted task “Mua sữa” of Minh Anh")
const targetOf = (kind: Kind, title: string, ownerName: string) =>
  `${kind} “${title}” of ${ownerName}`;

// ----- Tra cứu phụ: không phụ thuộc tên quan hệ trong schema, chỉ dùng các cột id -----
async function ownersOf(ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map<string, Owner>();
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true, email: true },
  });
  return new Map(users.map((u) => [u.id, u]));
}

async function projectNamesOf(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((i): i is string => i !== null))];
  if (unique.length === 0) return new Map<string, string>();
  const rows = await prisma.project.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((p) => [p.id, p.name]));
}

// Tên người sở hữu và project đang được lọc, để giao diện hiện thành "chip"
async function contextOf(ownerId?: string, projectId?: string) {
  const owner = ownerId
    ? await prisma.user.findUnique({
        where: { id: ownerId },
        select: { id: true, name: true },
      })
    : null;
  let project: { id: string; name: string } | null = null;
  if (projectId === "inbox") project = { id: "inbox", name: "Inbox" };
  else if (projectId) {
    project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true },
    });
  }
  return { owner, project };
}

type HistoryRow = {
  id: string;
  reason: string;
  moderatorName: string;
  createdAt: Date;
  restoredAt: Date | null;
};

const toHistory = (m: HistoryRow) => ({
  id: m.id,
  reason: m.reason,
  moderator: m.moderatorName,
  at: m.createdAt.toISOString(),
  restoredAt: m.restoredAt?.toISOString() ?? null,
});

function toTaskItem(
  t: Task,
  owners: Map<string, Owner>,
  projects: Map<string, string>,
  moderated: boolean,
) {
  return {
    id: t.id,
    title: t.title,
    priority: t.priority,
    dueDate: day(t.dueDate),
    completed: t.completedAt !== null,
    isSubtask: t.parentId !== null,
    owner: owners.get(t.userId) ?? unknownOwner(t.userId),
    project: t.projectId
      ? {
          id: t.projectId,
          name: projects.get(t.projectId) ?? "Unknown project",
        }
      : null,
    createdAt: t.createdAt.toISOString(),
    moderated,
  };
}

function toProjectItem(
  p: Project,
  owners: Map<string, Owner>,
  taskCount: number,
  moderated: boolean,
) {
  return {
    id: p.id,
    name: p.name,
    owner: owners.get(p.userId) ?? unknownOwner(p.userId),
    taskCount,
    createdAt: p.createdAt.toISOString(),
    moderated,
  };
}

// ----- Danh sách -----
async function listTasks(q: ListContentTasksQuery) {
  const where: Prisma.TaskWhereInput = {
    ...(q.owner ? { userId: q.owner } : {}),
    ...(q.project
      ? { projectId: q.project === "inbox" ? null : q.project }
      : {}),
    ...(q.status === "open"
      ? { completedAt: null }
      : q.status === "completed"
        ? { completedAt: { not: null } }
        : {}),
    ...(q.priority ? { priority: q.priority } : {}),
    ...(q.moderated === "true"
      ? { moderations: { some: { restoredAt: null } } }
      : q.moderated === "false"
        ? { moderations: { none: { restoredAt: null } } }
        : {}),
    ...(q.q
      ? {
          OR: [
            { title: { contains: q.q, mode: "insensitive" } },
            { description: { contains: q.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const dir = q.sort === "newest" ? "desc" : "asc";

  const [total, rows] = await prisma.$transaction([
    prisma.task.count({ where }),
    prisma.task.findMany({
      where,
      orderBy: [{ createdAt: dir }, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        moderations: {
          where: { restoredAt: null },
          select: { id: true },
          take: 1,
        },
      },
    }),
  ]);

  const [owners, projects, context] = await Promise.all([
    ownersOf(rows.map((r) => r.userId)),
    projectNamesOf(rows.map((r) => r.projectId)),
    contextOf(q.owner, q.project),
  ]);
  return {
    items: rows.map((r) =>
      toTaskItem(r, owners, projects, r.moderations.length > 0),
    ),
    total,
    page: q.page,
    pageSize: q.pageSize,
    context,
  };
}

async function listProjects(q: ListContentProjectsQuery) {
  const where: Prisma.ProjectWhereInput = {
    ...(q.owner ? { userId: q.owner } : {}),
    ...(q.moderated === "true"
      ? { moderations: { some: { restoredAt: null } } }
      : q.moderated === "false"
        ? { moderations: { none: { restoredAt: null } } }
        : {}),
    ...(q.q ? { name: { contains: q.q, mode: "insensitive" } } : {}),
  };
  const dir = q.sort === "newest" ? "desc" : "asc";

  const [total, rows] = await prisma.$transaction([
    prisma.project.count({ where }),
    prisma.project.findMany({
      where,
      orderBy: [{ createdAt: dir }, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      include: {
        moderations: {
          where: { restoredAt: null },
          select: { id: true },
          take: 1,
        },
      },
    }),
  ]);

  const ids = rows.map((r) => r.id);
  const [owners, counts, context] = await Promise.all([
    ownersOf(rows.map((r) => r.userId)),
    ids.length > 0
      ? prisma.task.groupBy({
          by: ["projectId"],
          where: { projectId: { in: ids } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    contextOf(q.owner),
  ]);
  const taskCounts = new Map(counts.map((c) => [c.projectId, c._count._all]));

  return {
    items: rows.map((r) =>
      toProjectItem(
        r,
        owners,
        taskCounts.get(r.id) ?? 0,
        r.moderations.length > 0,
      ),
    ),
    total,
    page: q.page,
    pageSize: q.pageSize,
    context: { owner: context.owner, project: null },
  };
}

// Mở xem nội dung riêng tư của người khác cũng được ghi lại (mở lại cùng mục trong 10 phút không ghi thêm)
async function recordView(
  kind: Kind,
  title: string,
  ownerName: string,
  actor: AuditActor,
  req: Request,
) {
  const target = targetOf(kind, title, ownerName);
  const recent = await prisma.auditLog.findFirst({
    where: {
      action: "content.view",
      actorId: actor.id,
      target,
      at: { gt: new Date(Date.now() - 10 * 60_000) },
    },
    select: { id: true },
  });
  if (!recent)
    await auditService.record({ action: "content.view", actor, target, req });
}

// ----- Chi tiết -----
async function getTask(id: string, actor: AuditActor, req: Request) {
  const task = await prisma.task.findUnique({
    where: { id },
    include: {
      labels: { select: { name: true } },
      moderations: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!task) throw notFound();

  const [owners, projects, subtasks] = await Promise.all([
    ownersOf([task.userId]),
    projectNamesOf([task.projectId]),
    prisma.task.findMany({
      where: { parentId: id },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: 50,
      select: { id: true, title: true, completedAt: true },
    }),
  ]);
  const item = toTaskItem(
    task,
    owners,
    projects,
    task.moderations.some((m) => m.restoredAt === null),
  );
  await recordView("task", task.title, item.owner.name, actor, req);

  return {
    ...item,
    description: task.description,
    dueTime: task.dueTime,
    recurring: task.recurrence !== null,
    labels: task.labels.map((l) => l.name),
    subtasks: subtasks.map((s) => ({
      id: s.id,
      title: s.title,
      completed: s.completedAt !== null,
    })),
    history: task.moderations.map(toHistory),
  };
}

async function getProject(id: string, actor: AuditActor, req: Request) {
  const project = await prisma.project.findUnique({
    where: { id },
    include: { moderations: { orderBy: { createdAt: "desc" } } },
  });
  if (!project) throw notFound();

  const [owners, openTasks, completedTasks, recent] = await Promise.all([
    ownersOf([project.userId]),
    prisma.task.count({ where: { projectId: id, completedAt: null } }),
    prisma.task.count({ where: { projectId: id, completedAt: { not: null } } }),
    prisma.task.findMany({
      where: { projectId: id, parentId: null },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, title: true, completedAt: true },
    }),
  ]);
  const item = toProjectItem(
    project,
    owners,
    openTasks + completedTasks,
    project.moderations.some((m) => m.restoredAt === null),
  );
  await recordView("project", project.name, item.owner.name, actor, req);

  return {
    ...item,
    openTasks,
    completedTasks,
    recentTasks: recent.map((t) => ({
      id: t.id,
      title: t.title,
      completed: t.completedAt !== null,
    })),
    history: project.moderations.map(toHistory),
  };
}

// ----- Xử lý: ẩn, khôi phục, xóa -----
type Item = { title: string; description: string; ownerId: string };

async function loadItem(kind: Kind, id: string): Promise<Item> {
  if (kind === "task") {
    const task = await prisma.task.findUnique({ where: { id } });
    if (!task) throw notFound();
    return {
      title: task.title,
      description: task.description,
      ownerId: task.userId,
    };
  }
  const project = await prisma.project.findUnique({ where: { id } });
  if (!project) throw notFound();
  return { title: project.name, description: "", ownerId: project.userId };
}

function writeText(
  tx: Prisma.TransactionClient,
  kind: Kind,
  id: string,
  title: string,
  description: string,
) {
  return kind === "task"
    ? tx.task.update({ where: { id }, data: { title, description } })
    : tx.project.update({ where: { id }, data: { name: title } });
}

async function moderate(
  kind: Kind,
  action: Action,
  id: string,
  reason: string | null,
  actor: AuditActor,
  req: Request,
) {
  const item = await loadItem(kind, id);
  const owner =
    (await ownersOf([item.ownerId])).get(item.ownerId) ??
    unknownOwner(item.ownerId);
  const target = targetOf(kind, item.title, owner.name);
  const active = await prisma.contentModeration.findFirst({
    where: { ...refOf(kind, id), restoredAt: null },
  });

  // Thông báo cho chủ sở hữu (hiện trong chuông thông báo của ứng dụng Todoist)
  const notify = (
    tx: Prisma.TransactionClient,
    key: string,
    title: string,
    body: string,
  ) =>
    tx.notification.create({
      data: {
        userId: item.ownerId,
        kind: "moderation",
        title,
        body: clip(body, 300),
        taskId: kind === "task" ? id : null,
        dedupeKey: key,
      },
    });

  if (action === "redact") {
    if (active)
      throw new AppError(409, "ALREADY_REDACTED", "Nội dung này đã bị ẩn");
    await prisma.$transaction(async (tx) => {
      const record = await tx.contentModeration.create({
        data: {
          kind: kind === "task" ? "TASK" : "PROJECT",
          ...refOf(kind, id),
          ownerId: item.ownerId,
          originalTitle: item.title,
          originalDescription: item.description,
          reason: reason ?? "",
          moderatorId: actor.id ?? "",
          moderatorName: actor.name,
        },
      });
      await writeText(tx, kind, id, REDACTED_TITLE, "");
      await notify(
        tx,
        `moderation:redact:${record.id}`,
        `Your ${kind} was hidden by a moderator`,
        `“${item.title}”: ${reason}`,
      );
      await auditService.record(
        {
          action: "content.redact",
          actor,
          target,
          changes: [
            { label: "Title", before: item.title, after: REDACTED_TITLE },
            { label: "Reason", before: null, after: reason },
          ],
          req,
        },
        tx,
      );
    });
    return;
  }

  if (action === "restore") {
    if (!active)
      throw new AppError(409, "NOT_REDACTED", "Nội dung này chưa bị ẩn");
    // Chủ sở hữu đã tự sửa lại thì không ghi đè (đánh dấu đã xử lý để không còn hiện "Redacted")
    if (item.title !== REDACTED_TITLE) {
      await prisma.contentModeration.update({
        where: { id: active.id },
        data: { restoredAt: new Date() },
      });
      throw new AppError(
        409,
        "CHANGED_BY_OWNER",
        "Chủ sở hữu đã sửa lại mục này nên không khôi phục bản cũ",
      );
    }
    await prisma.$transaction(async (tx) => {
      await writeText(
        tx,
        kind,
        id,
        active.originalTitle,
        active.originalDescription,
      );
      await tx.contentModeration.update({
        where: { id: active.id },
        data: { restoredAt: new Date() },
      });
      await notify(
        tx,
        `moderation:restore:${active.id}`,
        `Your ${kind} was restored`,
        `“${active.originalTitle}” is visible again.`,
      );
      await auditService.record(
        {
          action: "content.restore",
          actor,
          target: targetOf(kind, active.originalTitle, owner.name),
          changes: [
            {
              label: "Title",
              before: REDACTED_TITLE,
              after: active.originalTitle,
            },
          ],
          req,
        },
        tx,
      );
    });
    return;
  }

  // delete
  const taskCount =
    kind === "project"
      ? await prisma.task.count({ where: { projectId: id } })
      : 0;
  await prisma.$transaction(async (tx) => {
    await notify(
      tx,
      `moderation:delete:${id}`,
      `Your ${kind} was deleted by a moderator`,
      `“${item.title}”: ${reason}`,
    );
    await auditService.record(
      {
        action: "content.delete",
        actor,
        target,
        changes: [
          { label: "Title", before: item.title, after: null },
          ...(taskCount > 0
            ? [
                {
                  label: "Tasks",
                  before: `${taskCount} deleted with it`,
                  after: null,
                },
              ]
            : []),
          { label: "Reason", before: null, after: reason },
        ],
        req,
      },
      tx,
    );
    // Xóa project kéo theo task của nó, xóa task kéo theo task con (onDelete: Cascade trong schema)
    if (kind === "task") await tx.task.delete({ where: { id } });
    else await tx.project.delete({ where: { id } });
  });
}

export const contentService = {
  listTasks,
  listProjects,
  getTask,
  getProject,
  moderate,
};
