import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { Project } from "../generated/prisma/client.js";
import type {
  CreateProjectInput,
  UpdateProjectInput,
} from "../validators/project.validator.js";
import { computePositionUpdates } from "../utils/reorder.js";

const MAX_PROJECTS = 100;

const toPublicProject = (p: Project) => ({
  id: p.id,
  name: p.name,
  color: p.color,
  position: p.position,
  createdAt: p.createdAt.toISOString(),
});

async function findOwned(userId: string, id: string) {
  const project = await prisma.project.findFirst({ where: { id, userId } });
  if (!project)
    throw new AppError(404, "PROJECT_NOT_FOUND", "Không tìm thấy project");
  return project;
}

export const projectService = {
  async list(userId: string) {
    const projects = await prisma.project.findMany({
      where: { userId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    return projects.map(toPublicProject);
  },

  async create(userId: string, input: CreateProjectInput) {
    const count = await prisma.project.count({ where: { userId } });
    if (count >= MAX_PROJECTS) {
      throw new AppError(
        400,
        "PROJECT_LIMIT",
        `Mỗi tài khoản tối đa ${MAX_PROJECTS} project`,
      );
    }
    // Project mới nằm cuối danh sách
    const { _max } = await prisma.project.aggregate({
      where: { userId },
      _max: { position: true },
    });
    const project = await prisma.project.create({
      data: {
        userId,
        name: input.name,
        color: input.color,
        position: (_max.position ?? 0) + 1,
      },
    });
    return toPublicProject(project);
  },

  async update(userId: string, id: string, input: UpdateProjectInput) {
    await findOwned(userId, id);
    const project = await prisma.project.update({ where: { id }, data: input });
    return toPublicProject(project);
  },

  // Xóa project kéo theo xóa toàn bộ task của nó (onDelete: Cascade)
  async remove(userId: string, id: string) {
    const project = await findOwned(userId, id);

    await prisma.$transaction(async (tx) => {
      const tasks = await tx.task.findMany({
        where: { projectId: id, userId },
        select: { id: true, title: true },
      });
      if (tasks.length > 0) {
        await tx.activityEvent.createMany({
          data: tasks.map((t) => ({
            userId,
            action: "DELETED" as const,
            taskId: t.id,
            taskTitle: t.title,
            projectId: id,
            projectName: project.name,
          })),
        });
      }
      await tx.project.delete({ where: { id } });
    });
  },

  async reorder(userId: string, orderedIds: string[]) {
    const rows = await prisma.project.findMany({
      where: { userId, id: { in: orderedIds } },
      select: { id: true, position: true },
    });
    if (rows.length !== orderedIds.length) {
      throw new AppError(
        404,
        "PROJECT_NOT_FOUND",
        "Không tìm thấy một hoặc nhiều project",
      );
    }

    const updates = computePositionUpdates(rows, orderedIds);
    if (updates.length > 0) {
      await prisma.$transaction(
        updates.map((u) =>
          prisma.project.update({
            where: { id: u.id },
            data: { position: u.position },
          }),
        ),
      );
    }
  },
};
