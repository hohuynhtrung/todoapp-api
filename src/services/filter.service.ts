import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/app-error.js";
import type { Filter } from "../generated/prisma/client.js";
import type {
  CreateFilterInput,
  UpdateFilterInput,
} from "../validators/filter.validator.js";

const MAX_FILTERS = 150;

const toPublicFilter = (f: Filter) => ({
  id: f.id,
  name: f.name,
  query: f.query,
  color: f.color,
  isFavorite: f.isFavorite,
  createdAt: f.createdAt.toISOString(),
});

async function findOwned(userId: string, id: string) {
  const filter = await prisma.filter.findFirst({ where: { id, userId } });
  if (!filter)
    throw new AppError(404, "FILTER_NOT_FOUND", "Không tìm thấy bộ lọc");
  return filter;
}

export const filterService = {
  async list(userId: string) {
    const filters = await prisma.filter.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    });
    return filters.map(toPublicFilter);
  },

  async create(userId: string, input: CreateFilterInput) {
    if ((await prisma.filter.count({ where: { userId } })) >= MAX_FILTERS) {
      throw new AppError(
        400,
        "FILTER_LIMIT",
        `Mỗi tài khoản tối đa ${MAX_FILTERS} bộ lọc`,
      );
    }
    const filter = await prisma.filter.create({ data: { userId, ...input } });
    return toPublicFilter(filter);
  },

  async update(userId: string, id: string, input: UpdateFilterInput) {
    await findOwned(userId, id);
    const filter = await prisma.filter.update({ where: { id }, data: input });
    return toPublicFilter(filter);
  },

  async remove(userId: string, id: string) {
    await findOwned(userId, id);
    await prisma.filter.delete({ where: { id } });
  },
};
