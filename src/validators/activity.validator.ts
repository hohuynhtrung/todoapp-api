import { z } from "zod";

export const listActivityQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(), // "inbox" = task không thuộc project nào
  action: z.enum(["added", "completed", "uncompleted", "deleted"]).optional(),
  from: z.coerce.date().optional(), // từ thời điểm này (gồm)
  to: z.coerce.date().optional(), // đến trước thời điểm này (không gồm)
});
