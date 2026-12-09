import type { Request, Response } from "express";
import { z } from "zod";
import { notificationService } from "../services/notification.service.js";

const ok = (res: Response, data: unknown = null) =>
  res.json({ success: true, data });

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const list = async (req: Request, res: Response) => {
  const { limit } = listQuery.parse(req.query);
  ok(res, await notificationService.list(req.userId!, limit));
};

export const markRead = async (req: Request, res: Response) => {
  await notificationService.markRead(req.userId!, String(req.params.id));
  ok(res);
};

export const markAllRead = async (req: Request, res: Response) => {
  await notificationService.markAllRead(req.userId!);
  ok(res);
};
