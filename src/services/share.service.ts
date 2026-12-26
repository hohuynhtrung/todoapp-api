import { randomBytes } from "node:crypto";
import type { Request } from "express";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { reportService, type ReportCategory } from "./report.service.js";

const projectNotFound = () =>
  new AppError(404, "PROJECT_NOT_FOUND", "Không tìm thấy project");
const shareNotFound = () =>
  new AppError(
    404,
    "SHARE_NOT_FOUND",
    "Liên kết không tồn tại hoặc đã bị thu hồi",
  );

async function ownedProject(userId: string, id: string) {
  const project = await prisma.project.findFirst({ where: { id, userId } });
  if (!project) throw projectNotFound();
  return project;
}

const state = (token: string | null) => ({ shared: token !== null, token });

// ----- Dành cho chủ project -----
async function getState(userId: string, projectId: string) {
  return state((await ownedProject(userId, projectId)).shareToken);
}

async function enable(userId: string, projectId: string) {
  const project = await ownedProject(userId, projectId);
  if (project.shareToken) return state(project.shareToken);
  const token = randomBytes(24).toString("base64url"); // 192 bit ngẫu nhiên, không đoán được
  await prisma.project.update({
    where: { id: projectId },
    data: { shareToken: token },
  });
  return state(token);
}

async function disable(userId: string, projectId: string) {
  await ownedProject(userId, projectId);
  await prisma.project.update({
    where: { id: projectId },
    data: { shareToken: null },
  });
  return state(null);
}

// ----- Công khai (ai có liên kết cũng xem được, chỉ đọc) -----
async function view(token: string) {
  const project = await prisma.project.findUnique({
    where: { shareToken: token },
  });
  if (!project) throw shareNotFound();

  const [owner, tasks] = await Promise.all([
    prisma.user.findUnique({
      where: { id: project.userId },
      select: { name: true },
    }),
    prisma.task.findMany({
      where: { projectId: project.id },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: 500,
      select: {
        id: true,
        title: true,
        description: true,
        completedAt: true,
        dueDate: true,
        parentId: true,
      },
    }),
  ]);
  return {
    project: { name: project.name },
    owner: { name: owner?.name ?? "Unknown" },
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      completed: t.completedAt !== null,
      dueDate: t.dueDate ? t.dueDate.toISOString().slice(0, 10) : null,
      parentId: t.parentId,
    })),
  };
}

// Báo cáo đi qua mã chia sẻ: chỉ báo cáo được những gì thực sự nhìn thấy, không đoán id được
async function report(
  token: string,
  reporterId: string,
  input: { category: ReportCategory; details: string; taskId?: string },
  req: Request,
) {
  const project = await prisma.project.findUnique({
    where: { shareToken: token },
  });
  if (!project) throw shareNotFound();
  if (project.userId === reporterId) {
    throw new AppError(
      400,
      "CANNOT_REPORT_OWN",
      "Bạn không thể báo cáo nội dung của chính mình",
    );
  }

  if (input.taskId) {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, projectId: project.id },
      select: { id: true },
    });
    if (!task)
      throw new AppError(404, "CONTENT_NOT_FOUND", "Không tìm thấy nội dung");
  }
  const reporter = await prisma.user.findUnique({
    where: { id: reporterId },
    select: { id: true, name: true, email: true },
  });
  if (!reporter)
    throw new AppError(401, "UNAUTHORIZED", "Phiên đăng nhập không hợp lệ");

  const target = input.taskId
    ? await reportService.resolveTarget("task", input.taskId)
    : await reportService.resolveTarget("project", project.id);
  await reportService.create(
    target,
    { id: reporter.id, name: reporter.name },
    "USER",
    { category: input.category, details: input.details },
    { id: reporter.id, name: reporter.name, email: reporter.email },
    req,
  );
}

export const shareService = { getState, enable, disable, view, report };
