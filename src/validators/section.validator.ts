import { z } from "zod";
import { reorderSchema } from "./reorder.validator.js";

const name = z
  .string()
  .trim()
  .min(1, "Tên section không được để trống")
  .max(120);

export const createSectionSchema = z.object({
  projectId: z.string().min(1),
  name,
});
export const updateSectionSchema = z.object({ name });
export const reorderSectionsSchema = reorderSchema.extend({
  projectId: z.string().min(1),
});

export type CreateSectionInput = z.infer<typeof createSectionSchema>;
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>;
