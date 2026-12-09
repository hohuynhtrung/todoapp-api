import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { decodeCursor, encodeCursor } from "../utils/cursor.js";
import { computePositionUpdates } from "../utils/reorder.js";
import { logActivity } from "./activity.service.js";
import type { Prisma, Task } from "../generated/prisma/client.js";
import type {
  CreateTaskInput,
  UpdateTaskInput,
} from "../validators/task.validator.js";

type Db = Prisma.TransactionClient;

const MAX_DEPTH = 4; // task gốc là cấp 1, task con sâu nhất là cấp 4

import {
  firstDue,
  firstOccurrence,
  nextDue,
  nextOccurrence,
  type Recurrence,
} from "../utils/recurrence.js";
import { recurrenceSchema } from "../validators/recurrence.validator.js";

const todayUTC = () => new Date().toISOString().slice(0, 10);
const dateOnly = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

// Giờ chỉ có nghĩa khi task có ngày; nhắc việc chỉ có nghĩa khi task có giờ
function normalizeSchedule(
  dueDate: string | null,
  dueTime: string | null,
  reminders: number[],
) {
  if (!dueDate)
    return { dueDate: null, dueTime: null, reminders: [] as number[] };
  if (!dueTime) return { dueDate, dueTime: null, reminders: [] as number[] };
  return {
    dueDate,
    dueTime,
    reminders: [...new Set(reminders)].sort((a, b) => a - b),
  };
}

// Đọc quy tắc đã lưu; dữ liệu hỏng thì coi như không lặp
function parseStoredRecurrence(json: string | null): Recurrence | null {
  if (!json) return null;
  try {
    const parsed = recurrenceSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const withLabels = { labels: { select: { id: true } } } as const;
type TaskWithLabels = Prisma.TaskGetPayload<{ include: typeof withLabels }>;

const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);

const toPublicTask = (t: TaskWithLabels) => ({
  id: t.id,
  title: t.title,
  description: t.description,
  priority: t.priority,
  dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
  dueTime: t.dueTime,
  reminders: t.reminders,
  projectId: t.projectId,
  sectionId: t.sectionId,
  parentId: t.parentId,
  labelIds: t.labels.map((l) => l.id),
  position: t.position,
  recurrence: parseStoredRecurrence(t.recurrence),
  completedAt: t.completedAt ? t.completedAt.toISOString() : null,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

// ---------- Các hàm xử lý cây task (thuần, không đụng DB) ----------
type Node = { id: string; parentId: string | null };

function childrenMap(nodes: Node[]) {
  const map = new Map<string, string[]>();
  for (const n of nodes) {
    if (!n.parentId) continue;
    const list = map.get(n.parentId) ?? [];
    list.push(n.id);
    map.set(n.parentId, list);
  }
  return map;
}

function descendantIds(map: Map<string, string[]>, id: string) {
  const out: string[] = [];
  const stack = [...(map.get(id) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop()!;
    out.push(current);
    stack.push(...(map.get(current) ?? []));
  }
  return out;
}

// Chiều cao cây con tính từ task này (task không có con = 1)
function subtreeHeight(map: Map<string, string[]>, id: string): number {
  return (
    1 +
    (map.get(id) ?? []).reduce(
      (max, k) => Math.max(max, subtreeHeight(map, k)),
      0,
    )
  );
}

// Cấp của task (gốc = 1)
function depthOf(byId: Map<string, Node>, id: string) {
  let depth = 1;
  let current = byId.get(id);
  while (current?.parentId && depth <= MAX_DEPTH + 1) {
    depth++;
    current = byId.get(current.parentId);
  }
  return depth;
}

const byIdMap = (nodes: Node[]) =>
  new Map(nodes.map((n) => [n.id, n] as const));

// ---------- Các hàm truy vấn dùng chung ----------
async function findOwned(userId: string, id: string) {
  const task = await prisma.task.findFirst({ where: { id, userId } });
  if (!task) throw new AppError(404, "TASK_NOT_FOUND", "Không tìm thấy task");
  return task;
}

async function getOwnedProject(userId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true, name: true },
  });
  if (!project)
    throw new AppError(404, "PROJECT_NOT_FOUND", "Không tìm thấy project");
  return project;
}

async function assertLabelsOwned(userId: string, ids: string[]) {
  if (ids.length === 0) return;
  const count = await prisma.label.count({
    where: { userId, id: { in: ids } },
  });
  if (count !== ids.length)
    throw new AppError(404, "LABEL_NOT_FOUND", "Không tìm thấy nhãn");
}

// Section phải thuộc đúng project (Inbox không có section)
async function assertSectionInProject(
  userId: string,
  sectionId: string,
  projectId: string | null,
) {
  const section = await prisma.section.findFirst({
    where: { id: sectionId, userId },
    select: { projectId: true },
  });
  if (!section)
    throw new AppError(404, "SECTION_NOT_FOUND", "Không tìm thấy section");
  if (section.projectId !== projectId) {
    throw new AppError(
      400,
      "SECTION_MISMATCH",
      "Section không thuộc project này",
    );
  }
}

async function projectNameOf(db: Db, userId: string, projectId: string | null) {
  if (!projectId) return null;
  const project = await db.project.findFirst({
    where: { id: projectId, userId },
    select: { name: true },
  });
  return project?.name ?? null;
}

// Vị trí ngay sau task cuối của một nhóm anh em (cùng project, section và task cha)
type Group = {
  projectId: string | null;
  sectionId: string | null;
  parentId: string | null;
};

async function nextPosition(userId: string, group: Group) {
  const { _max } = await prisma.task.aggregate({
    where: { userId, ...group },
    _max: { position: true },
  });
  return (_max.position ?? 0) + 1;
}

// Hoàn thành task gốc và mọi task con còn mở; trả về danh sách vừa hoàn thành
async function completeTree(tx: Db, userId: string, root: Task, now: Date) {
  const nodes = await tx.task.findMany({
    where: { userId, projectId: root.projectId },
    select: { id: true, parentId: true },
  });
  const ids = [root.id, ...descendantIds(childrenMap(nodes), root.id)];
  const open = await tx.task.findMany({
    where: { id: { in: ids }, userId, completedAt: null },
    select: { id: true, title: true },
  });
  await tx.task.updateMany({
    where: { id: { in: open.map((t) => t.id) }, userId },
    data: { completedAt: now }, // cùng một mốc thời gian cho cả nhóm, dùng để mở lại đúng nhóm đó
  });
  return open;
}

// Mở lại: các task cha đang hoàn thành (để cây luôn nhất quán) và các task con được hoàn thành CÙNG LÚC với task này
async function reopenTree(tx: Db, userId: string, root: Task) {
  const rows = await tx.task.findMany({
    where: { userId, projectId: root.projectId },
    select: { id: true, parentId: true, title: true, completedAt: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r] as const));
  const stamp = root.completedAt?.getTime();
  const targets = new Map<string, { id: string; title: string }>();

  let current = root.parentId ? byId.get(root.parentId) : undefined;
  while (current?.completedAt) {
    targets.set(current.id, { id: current.id, title: current.title });
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  for (const did of descendantIds(childrenMap(rows), root.id)) {
    const n = byId.get(did);
    if (n?.completedAt && n.completedAt.getTime() === stamp) {
      targets.set(did, { id: n.id, title: n.title });
    }
  }

  if (targets.size > 0) {
    await tx.task.updateMany({
      where: { id: { in: [...targets.keys()] }, userId },
      data: { completedAt: null },
    });
  }
  return [...targets.values()];
}

export const taskService = {
  // Task chưa hoàn thành (không phân trang)
  async list(userId: string) {
    const tasks = await prisma.task.findMany({
      where: { userId, completedAt: null },
      include: withLabels,
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    return tasks.map(toPublicTask);
  },

  // Task đã hoàn thành: mới nhất trước, phân trang theo con trỏ
  async listCompleted(
    userId: string,
    opts: {
      limit: number;
      cursor?: string;
      projectId?: string;
      from?: Date;
      to?: Date;
    },
  ) {
    const cur = opts.cursor ? decodeCursor(opts.cursor) : null;

    const rows = await prisma.task.findMany({
      where: {
        userId,
        completedAt: {
          not: null,
          ...(opts.from ? { gte: opts.from } : {}),
          ...(opts.to ? { lt: opts.to } : {}),
        },
        ...(opts.projectId
          ? { projectId: opts.projectId === "inbox" ? null : opts.projectId }
          : {}),
        ...(cur
          ? {
              OR: [
                { completedAt: { lt: cur.at } },
                { completedAt: cur.at, id: { lt: cur.id } },
              ],
            }
          : {}),
      },
      include: withLabels,
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: opts.limit + 1,
    });

    const hasMore = rows.length > opts.limit;
    const page = hasMore ? rows.slice(0, opts.limit) : rows;
    const last = page[page.length - 1];
    return {
      tasks: page.map(toPublicTask),
      nextCursor:
        hasMore && last?.completedAt
          ? encodeCursor(last.completedAt, last.id)
          : null,
    };
  },

  async create(userId: string, input: CreateTaskInput) {
    let projectId = input.projectId ?? null;
    let sectionId = input.sectionId ?? null;
    const parentId = input.parentId ?? null;
    const recurrence = input.recurrence ?? null;
    const now = { date: input.today ?? todayUTC(), time: input.now ?? "00:00" };
    let dueDate = input.dueDate ?? null;
    let dueTime = input.dueTime ?? null;
    if (recurrence && !dueDate) {
      const first = firstDue(recurrence, now);
      dueDate = first.date;
      dueTime = dueTime ?? first.time;
    }
    // Có giờ mà chưa chọn nhắc việc thì mặc định nhắc đúng giờ
    const schedule = normalizeSchedule(
      dueDate,
      dueTime,
      input.reminders ?? (dueTime ? [0] : []),
    );

    if (parentId) {
      const parent = await prisma.task.findFirst({
        where: { id: parentId, userId },
      });
      if (!parent || parent.completedAt) {
        throw new AppError(404, "PARENT_NOT_FOUND", "Không tìm thấy task cha");
      }
      const nodes = await prisma.task.findMany({
        where: { userId, projectId: parent.projectId },
        select: { id: true, parentId: true },
      });
      if (depthOf(byIdMap(nodes), parent.id) + 1 > MAX_DEPTH) {
        throw new AppError(
          400,
          "MAX_DEPTH",
          `Sub-task chỉ lồng được tối đa ${MAX_DEPTH} cấp`,
        );
      }
      // Task con luôn cùng project và section với task cha
      projectId = parent.projectId;
      sectionId = parent.sectionId;
    } else if (sectionId) {
      await assertSectionInProject(userId, sectionId, projectId);
    }

    const project = projectId ? await getOwnedProject(userId, projectId) : null;
    const labelIds = [...new Set(input.labelIds ?? [])];
    await assertLabelsOwned(userId, labelIds);
    const position = await nextPosition(userId, {
      projectId,
      sectionId,
      parentId,
    });

    const task = await prisma.$transaction(async (tx) => {
      const created = await tx.task.create({
        data: {
          userId,
          title: input.title,
          description: input.description,
          priority: input.priority,
          dueDate: schedule.dueDate ? toDate(schedule.dueDate) : null,
          dueTime: schedule.dueTime,
          reminders: schedule.reminders,
          recurrence: recurrence ? JSON.stringify(recurrence) : null,
          projectId,
          sectionId,
          parentId,
          position,
          labels: { connect: labelIds.map((id) => ({ id })) },
        },
        include: withLabels,
      });
      await logActivity(tx, {
        userId,
        action: "ADDED",
        taskId: created.id,
        taskTitle: created.title,
        projectId: created.projectId,
        projectName: project?.name ?? null,
      });
      return created;
    });
    return toPublicTask(task);
  },

  async update(userId: string, id: string, input: UpdateTaskInput) {
    const existing = await findOwned(userId, id);

    // --- Chuyển project / section: cả cây task con đi theo ---
    const projectChanged =
      input.projectId !== undefined && input.projectId !== existing.projectId;
    const sectionRequested =
      input.sectionId !== undefined && input.sectionId !== existing.sectionId;
    if (sectionRequested && !projectChanged && existing.parentId) {
      throw new AppError(
        400,
        "SUBTASK_SECTION",
        "Sub-task luôn nằm cùng section với task cha",
      );
    }
    const targetProjectId = projectChanged
      ? (input.projectId ?? null)
      : existing.projectId;
    const targetSectionId =
      projectChanged || sectionRequested
        ? (input.sectionId ?? null)
        : existing.sectionId;
    const moved = projectChanged || sectionRequested;

    if (projectChanged && targetProjectId)
      await getOwnedProject(userId, targetProjectId);
    if (moved && targetSectionId)
      await assertSectionInProject(userId, targetSectionId, targetProjectId);

    const data: {
      title?: string;
      description?: string;
      priority?: number;
      dueTime?: string | null;
      dueDate?: Date | null;
      reminders?: number[];
      projectId?: string | null;
      sectionId?: string | null;
      parentId?: string | null;
      position?: number;
      recurrence?: string | null;
      completedAt?: Date | null;
      labels?: { set: { id: string }[] };
    } = {};
    if (input.title !== undefined) data.title = input.title;
    if (input.description !== undefined) data.description = input.description;
    if (input.priority !== undefined) data.priority = input.priority;

    if (input.labelIds !== undefined) {
      const ids = [...new Set(input.labelIds)];
      await assertLabelsOwned(userId, ids);
      data.labels = { set: ids.map((labelId) => ({ id: labelId })) };
    }
    if (moved) {
      data.projectId = targetProjectId;
      data.sectionId = targetSectionId;
      // Chuyển sang project khác thì tách khỏi task cha; đổi section thì giữ nguyên (task gốc không có cha)
      if (projectChanged && existing.parentId) data.parentId = null;
      data.position = await nextPosition(userId, {
        projectId: targetProjectId,
        sectionId: targetSectionId,
        parentId: projectChanged ? null : existing.parentId,
      });
    }

    // --- Lịch: ngày, giờ, nhắc việc, lặp lại ---
    const now = { date: input.today ?? todayUTC(), time: input.now ?? "00:00" };
    const rule =
      input.recurrence !== undefined
        ? input.recurrence
        : parseStoredRecurrence(existing.recurrence);
    let dueDate =
      input.dueDate !== undefined ? input.dueDate : dateOnly(existing.dueDate);
    let dueTime =
      input.dueTime !== undefined ? input.dueTime : existing.dueTime;
    const reminders =
      input.reminders !== undefined ? input.reminders : existing.reminders;
    let scheduleTouched =
      input.dueDate !== undefined ||
      input.dueTime !== undefined ||
      input.reminders !== undefined;

    if (input.recurrence !== undefined) {
      data.recurrence = input.recurrence
        ? JSON.stringify(input.recurrence)
        : null;
      // Đặt lặp lại cho task chưa có ngày: lấy hạn đầu tiên theo quy tắc
      if (input.recurrence && !dueDate) {
        const first = firstDue(input.recurrence, now);
        dueDate = first.date;
        dueTime = dueTime ?? first.time;
        scheduleTouched = true;
      }
    }

    // --- Hoàn thành / mở lại: chỉ khi trạng thái THỰC SỰ đổi ---
    let completion: "COMPLETED" | "UNCOMPLETED" | "RECURRED" | null = null;
    if (input.completed !== undefined) {
      const wasCompleted = existing.completedAt !== null;
      if (input.completed && !wasCompleted) {
        if (rule) {
          // Task lặp lại sang kỳ kế (ngày, và cả giờ nếu lặp theo giờ)
          completion = "RECURRED";
          const next = nextDue(
            rule,
            dueDate ? { date: dueDate, time: dueTime } : null,
            now,
          );
          dueDate = next.date;
          dueTime = next.time;
          scheduleTouched = true;
        } else {
          completion = "COMPLETED";
        }
      }
      if (!input.completed && wasCompleted) {
        completion = "UNCOMPLETED";
        data.completedAt = null;
      }
    }

    if (scheduleTouched) {
      const s = normalizeSchedule(dueDate, dueTime, reminders);
      data.dueDate = s.dueDate ? toDate(s.dueDate) : null;
      data.dueTime = s.dueTime;
      data.reminders = s.reminders;
    }

    const task = await prisma.$transaction(async (tx) => {
      if (moved) {
        const nodes = await tx.task.findMany({
          where: { userId, projectId: existing.projectId },
          select: { id: true, parentId: true },
        });
        const ids = descendantIds(childrenMap(nodes), id);
        if (ids.length > 0) {
          await tx.task.updateMany({
            where: { id: { in: ids }, userId },
            data: { projectId: targetProjectId, sectionId: targetSectionId },
          });
        }
      }

      const affected: {
        id: string;
        title: string;
        action: "COMPLETED" | "UNCOMPLETED";
      }[] = [];
      if (completion === "COMPLETED") {
        const done = await completeTree(tx, userId, existing, new Date());
        affected.push(
          ...done.map((t) => ({ ...t, action: "COMPLETED" as const })),
        );
      } else if (completion === "UNCOMPLETED") {
        const reopened = await reopenTree(tx, userId, existing);
        affected.push(
          ...reopened.map((t) => ({ ...t, action: "UNCOMPLETED" as const })),
        );
      } else if (completion === "RECURRED") {
        // Task lặp lại sang kỳ kế: đặt lại các task con đã hoàn thành để dùng cho kỳ mới
        const nodes = await tx.task.findMany({
          where: { userId, projectId: existing.projectId },
          select: { id: true, parentId: true },
        });
        const ids = descendantIds(childrenMap(nodes), id);
        if (ids.length > 0) {
          await tx.task.updateMany({
            where: { id: { in: ids }, userId, completedAt: { not: null } },
            data: { completedAt: null },
          });
        }
      }

      const updated = await tx.task.update({
        where: { id },
        data,
        include: withLabels,
      });
      if (completion === "RECURRED") {
        affected.push({ id, title: updated.title, action: "COMPLETED" }); // mỗi lần tick là một lượt "completed"
      }
      if (completion === "UNCOMPLETED") {
        affected.push({ id, title: updated.title, action: "UNCOMPLETED" });
      }
      if (affected.length > 0) {
        const projectName = await projectNameOf(tx, userId, updated.projectId);
        await tx.activityEvent.createMany({
          data: affected.map((a) => ({
            userId,
            action: a.action,
            taskId: a.id,
            taskTitle: a.title,
            projectId: updated.projectId,
            projectName,
          })),
        });
      }
      return updated;
    });
    return toPublicTask(task);
  },

  // Xóa task kéo theo xóa mọi task con (onDelete: Cascade); mỗi task được ghi một sự kiện "deleted"
  async remove(userId: string, id: string) {
    const task = await findOwned(userId, id);

    await prisma.$transaction(async (tx) => {
      const rows = await tx.task.findMany({
        where: { userId, projectId: task.projectId },
        select: { id: true, parentId: true, title: true },
      });
      const titleOf = new Map(rows.map((r) => [r.id, r.title] as const));
      const ids = [id, ...descendantIds(childrenMap(rows), id)];
      const projectName = await projectNameOf(tx, userId, task.projectId);

      await tx.activityEvent.createMany({
        data: ids.map((taskId) => ({
          userId,
          action: "DELETED" as const,
          taskId,
          taskTitle: titleOf.get(taskId) ?? task.title,
          projectId: task.projectId,
          projectName,
        })),
      });
      await tx.task.delete({ where: { id } });
    });
  },

  // Nhận danh sách id theo thứ tự mới của MỘT nhóm anh em và đánh số lại 1..n.
  // Có `container` thì các task trong danh sách còn được chuyển vào nơi chứa đó (thụt lề, ra khỏi task cha, sang section khác).
  async reorder(
    userId: string,
    orderedIds: string[],
    container?: { parentId: string | null; sectionId: string | null },
  ) {
    const rows = await prisma.task.findMany({
      where: { userId, completedAt: null, id: { in: orderedIds } },
      select: {
        id: true,
        position: true,
        parentId: true,
        sectionId: true,
        projectId: true,
      },
    });
    if (rows.length !== orderedIds.length) {
      throw new AppError(
        404,
        "TASK_NOT_FOUND",
        "Không tìm thấy một hoặc nhiều task",
      );
    }

    const updates = computePositionUpdates(rows, orderedIds);

    // Chỉ đổi thứ tự
    if (!container) {
      if (updates.length > 0) {
        await prisma.$transaction(
          updates.map((u) =>
            prisma.task.update({
              where: { id: u.id },
              data: { position: u.position },
            }),
          ),
        );
      }
      return;
    }

    // Đổi cả nơi chứa
    if (new Set(rows.map((r) => r.projectId)).size !== 1) {
      throw new AppError(
        400,
        "MIXED_PROJECTS",
        "Các task phải thuộc cùng một project",
      );
    }
    const projectId = rows[0].projectId;
    const nodes = await prisma.task.findMany({
      where: { userId, projectId },
      select: { id: true, parentId: true },
    });
    const byId = byIdMap(nodes);
    const kids = childrenMap(nodes);

    const parentId = container.parentId;
    let sectionId = container.sectionId;

    if (parentId) {
      const parent = await prisma.task.findFirst({
        where: { id: parentId, userId, projectId, completedAt: null },
        select: { id: true, sectionId: true },
      });
      if (!parent)
        throw new AppError(404, "PARENT_NOT_FOUND", "Không tìm thấy task cha");
      sectionId = parent.sectionId; // task con theo section của task cha

      const parentDepth = depthOf(byId, parentId);
      for (const taskId of orderedIds) {
        if (
          taskId === parentId ||
          descendantIds(kids, taskId).includes(parentId)
        ) {
          throw new AppError(
            400,
            "TASK_CYCLE",
            "Không thể đặt task làm con của chính nó",
          );
        }
        if (parentDepth + subtreeHeight(kids, taskId) > MAX_DEPTH) {
          throw new AppError(
            400,
            "MAX_DEPTH",
            `Sub-task chỉ lồng được tối đa ${MAX_DEPTH} cấp`,
          );
        }
      }
    } else if (sectionId) {
      await assertSectionInProject(userId, sectionId, projectId);
    }

    await prisma.$transaction(async (tx) => {
      for (const r of rows) {
        if (r.parentId === parentId && r.sectionId === sectionId) continue;
        await tx.task.update({
          where: { id: r.id },
          data: { parentId, sectionId },
        });
        // Task con của task vừa chuyển đi theo section mới
        const desc = descendantIds(kids, r.id);
        if (desc.length > 0 && r.sectionId !== sectionId) {
          await tx.task.updateMany({
            where: { id: { in: desc }, userId },
            data: { sectionId },
          });
        }
      }
      for (const u of updates) {
        await tx.task.update({
          where: { id: u.id },
          data: { position: u.position },
        });
      }
    });
  },
};
