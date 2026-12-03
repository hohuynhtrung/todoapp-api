import { z } from "zod";
import { PROJECT_COLOR_KEYS } from "./project.validator.js";

// Tên nhãn không có khoảng trắng để gõ được dạng @tên trong tên task
const name = z
  .string()
  .trim()
  .min(1, "Tên nhãn không được để trống")
  .max(60)
  .regex(/^[\p{L}\p{N}_-]+$/u, "Tên nhãn chỉ gồm chữ, số, dấu _ và -");
const color = z.enum(PROJECT_COLOR_KEYS);

export const createLabelSchema = z.object({
  name,
  color: color.default("charcoal"),
  isFavorite: z.boolean().default(false),
});

export const updateLabelSchema = z
  .object({ name, color, isFavorite: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Không có dữ liệu để cập nhật",
  });

export type CreateLabelInput = z.infer<typeof createLabelSchema>;
export type UpdateLabelInput = z.infer<typeof updateLabelSchema>;
