import { z } from "zod";

export const reorderSchema = z.object({
  orderedIds: z
    .array(z.string().min(1))
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "Danh sách có id trùng nhau",
    }),
});

export const reorderTasksSchema = reorderSchema.extend({
  container: z
    .object({
      parentId: z.string().min(1).nullable(),
      sectionId: z.string().min(1).nullable(),
    })
    .optional(),
});
