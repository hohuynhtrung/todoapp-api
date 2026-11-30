import { z } from "zod";

// Danh sách màu phải khớp với bảng màu bên UI (utils/project-colors.ts)
export const PROJECT_COLOR_KEYS = [
  "berry_red",
  "red",
  "orange",
  "yellow",
  "olive_green",
  "lime_green",
  "green",
  "mint_green",
  "teal",
  "sky_blue",
  "light_blue",
  "blue",
  "grape",
  "violet",
  "lavender",
  "magenta",
  "salmon",
  "charcoal",
  "grey",
  "taupe",
] as const;

const name = z
  .string()
  .trim()
  .min(1, "Tên project không được để trống")
  .max(120);
const color = z.enum(PROJECT_COLOR_KEYS);

export const createProjectSchema = z.object({
  name,
  color: color.default("charcoal"),
});

export const updateProjectSchema = z
  .object({ name, color })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Không có dữ liệu để cập nhật",
  });

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
