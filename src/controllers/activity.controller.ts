import type { Request, Response } from "express";
import { activityService } from "../services/activity.service.js";
import { listActivityQuerySchema } from "../validators/activity.validator.js";

export const list = async (req: Request, res: Response) => {
  const query = listActivityQuerySchema.parse(req.query);
  res.json({
    success: true,
    data: await activityService.list(req.userId!, query),
  });
};
