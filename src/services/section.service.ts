import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import { computePositionUpdates } from "../utils/reorder.js";
import type { Section } from "../generated/prisma/client.js";
import type {
  CreateSectionInput,
  UpdateSectionInput,
} from "../validators/section.validator.js";

const MAX_SECTIONS_PER_PROJECT = 100;

const toPublicSection = (s: Section) => ({
  id: s.id,
  projectId: s.projectId,
  name: s.name,
  position: s.position,
  createdAt: s.createdAt.toISOString(),
});

async function findOwned(userId: string, id: string) {
  const section = await prisma.section.findFirst({ where: { id, userId } });
  if (!section)
    throw new AppError(404, "SECTION_NOT_FOUND", "Không tìm thấy section");
  return section;
}

export const sectionService = {
  // Toàn bộ section của người dùng (UI nhóm theo project)
  async list(userId: string) {
    const sections = await prisma.section.findMany({
      where: { userId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    return sections.map(toPublicSection);
  },

  async create(userId: string, input: CreateSectionInput) {
    const project = await prisma.project.findFirst({
      where: { id: input.projectId, userId },
      select: { id: true },
    });
    if (!project)
      throw new AppError(404, "PROJECT_NOT_FOUND", "Không tìm thấy project");

    const count = await prisma.section.count({
      where: { userId, projectId: project.id },
    });
    if (count >= MAX_SECTIONS_PER_PROJECT) {
      throw new AppError(
        400,
        "SECTION_LIMIT",
        `Mỗi project tối đa ${MAX_SECTIONS_PER_PROJECT} section`,
      );
    }

    const { _max } = await prisma.section.aggregate({
      where: { userId, projectId: project.id },
      _max: { position: true },
    });
    const section = await prisma.section.create({
      data: {
        userId,
        projectId: project.id,
        name: input.name,
        position: (_max.position ?? 0) + 1,
      },
    });
    return toPublicSection(section);
  },

  async update(userId: string, id: string, input: UpdateSectionInput) {
    await findOwned(userId, id);
    const section = await prisma.section.update({
      where: { id },
      data: { name: input.name },
    });
    return toPublicSection(section);
  },

  // Xóa section kéo theo xóa mọi task (và task con) trong section; mỗi task được ghi một sự kiện "deleted"
  async remove(userId: string, id: string) {
    const section = await findOwned(userId, id);

    await prisma.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: { id: section.projectId, userId },
        select: { name: true },
      });
      const tasks = await tx.task.findMany({
        where: { userId, sectionId: id },
        select: { id: true, title: true },
      });
      if (tasks.length > 0) {
        await tx.activityEvent.createMany({
          data: tasks.map((t) => ({
            userId,
            action: "DELETED" as const,
            taskId: t.id,
            taskTitle: t.title,
            projectId: section.projectId,
            projectName: project?.name ?? null,
          })),
        });
      }
      await tx.section.delete({ where: { id } });
    });
  },

  async reorder(userId: string, projectId: string, orderedIds: string[]) {
    const rows = await prisma.section.findMany({
      where: { userId, projectId, id: { in: orderedIds } },
      select: { id: true, position: true },
    });
    if (rows.length !== orderedIds.length) {
      throw new AppError(
        404,
        "SECTION_NOT_FOUND",
        "Không tìm thấy một hoặc nhiều section",
      );
    }

    const updates = computePositionUpdates(rows, orderedIds);
    if (updates.length > 0) {
      await prisma.$transaction(
        updates.map((u) =>
          prisma.section.update({
            where: { id: u.id },
            data: { position: u.position },
          }),
        ),
      );
    }
  },
};
