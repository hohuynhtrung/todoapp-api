import type { Request, Response } from "express";
import { labelService } from "../services/label.service.js";
import {
  createLabelSchema,
  updateLabelSchema,
} from "../validators/label.validator.js";

const ok = (res: Response, data: unknown = null, status = 200) =>
  res.status(status).json({ success: true, data });

export const list = async (req: Request, res: Response) => {
  ok(res, { labels: await labelService.list(req.userId!) });
};

export const create = async (req: Request, res: Response) => {
  const input = createLabelSchema.parse(req.body);
  ok(res, { label: await labelService.create(req.userId!, input) }, 201);
};

export const update = async (req: Request, res: Response) => {
  const patch = updateLabelSchema.parse(req.body);
  ok(res, {
    label: await labelService.update(req.userId!, String(req.params.id), patch),
  });
};

export const remove = async (req: Request, res: Response) => {
  await labelService.remove(req.userId!, String(req.params.id));
  ok(res);
};
