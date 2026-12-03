import { z } from "zod";
import { PROJECT_COLOR_KEYS } from "./project.validator.js";

const name = z
  .string()
  .trim()
  .min(1, "Tên bộ lọc không được để trống")
  .max(120);
const query = z
  .string()
  .trim()
  .min(1, "Truy vấn không được để trống")
  .max(1024);
const color = z.enum(PROJECT_COLOR_KEYS);

export const createFilterSchema = z.object({
  name,
  query,
  color: color.default("charcoal"),
  isFavorite: z.boolean().default(false),
});

export const updateFilterSchema = z
  .object({ name, query, color, isFavorite: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Không có dữ liệu để cập nhật",
  });

export type CreateFilterInput = z.infer<typeof createFilterSchema>;
export type UpdateFilterInput = z.infer<typeof updateFilterSchema>;
