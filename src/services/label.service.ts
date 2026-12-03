import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { Label } from "../generated/prisma/client.js";
import type {
  CreateLabelInput,
  UpdateLabelInput,
} from "../validators/label.validator.js";

const MAX_LABELS = 200;

const toPublicLabel = (l: Label) => ({
  id: l.id,
  name: l.name,
  color: l.color,
  isFavorite: l.isFavorite,
  createdAt: l.createdAt.toISOString(),
});

async function findOwned(userId: string, id: string) {
  const label = await prisma.label.findFirst({ where: { id, userId } });
  if (!label) throw new AppError(404, "LABEL_NOT_FOUND", "Không tìm thấy nhãn");
  return label;
}

// Tên nhãn không phân biệt hoa thường: "Work" và "work" là một
async function assertNameFree(userId: string, name: string, exceptId?: string) {
  const duplicate = await prisma.label.findFirst({
    where: {
      userId,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) throw new AppError(409, "LABEL_EXISTS", "Nhãn này đã tồn tại");
}

export const labelService = {
  async list(userId: string) {
    const labels = await prisma.label.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    });
    return labels.map(toPublicLabel);
  },

  async create(userId: string, input: CreateLabelInput) {
    if ((await prisma.label.count({ where: { userId } })) >= MAX_LABELS) {
      throw new AppError(
        400,
        "LABEL_LIMIT",
        `Mỗi tài khoản tối đa ${MAX_LABELS} nhãn`,
      );
    }
    await assertNameFree(userId, input.name);
    const label = await prisma.label.create({ data: { userId, ...input } });
    return toPublicLabel(label);
  },

  async update(userId: string, id: string, input: UpdateLabelInput) {
    await findOwned(userId, id);
    if (input.name !== undefined) await assertNameFree(userId, input.name, id);
    const label = await prisma.label.update({ where: { id }, data: input });
    return toPublicLabel(label);
  },

  // Xóa nhãn chỉ gỡ nhãn khỏi các task, không xóa task
  async remove(userId: string, id: string) {
    await findOwned(userId, id);
    await prisma.label.delete({ where: { id } });
  },
};
