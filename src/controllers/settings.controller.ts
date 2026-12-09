import type { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { isValidTimeZone } from "../utils/timezone.js";

const updateSchema = z.object({
  timeZone: z
    .string()
    .min(1)
    .max(64)
    .refine(isValidTimeZone, "Múi giờ không hợp lệ"),
});

export const update = async (req: Request, res: Response) => {
  const { timeZone } = updateSchema.parse(req.body);
  await prisma.user.update({ where: { id: req.userId! }, data: { timeZone } });
  res.json({ success: true, data: { timeZone } });
};
