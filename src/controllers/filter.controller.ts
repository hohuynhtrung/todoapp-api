import type { Request, Response } from "express";
import { filterService } from "../services/filter.service.js";
import {
  createFilterSchema,
  updateFilterSchema,
} from "../validators/filter.validator.js";

const ok = (res: Response, data: unknown = null, status = 200) =>
  res.status(status).json({ success: true, data });

export const list = async (req: Request, res: Response) => {
  ok(res, { filters: await filterService.list(req.userId!) });
};

export const create = async (req: Request, res: Response) => {
  const input = createFilterSchema.parse(req.body);
  ok(res, { filter: await filterService.create(req.userId!, input) }, 201);
};

export const update = async (req: Request, res: Response) => {
  const patch = updateFilterSchema.parse(req.body);
  ok(res, {
    filter: await filterService.update(
      req.userId!,
      String(req.params.id),
      patch,
    ),
  });
};

export const remove = async (req: Request, res: Response) => {
  await filterService.remove(req.userId!, String(req.params.id));
  ok(res);
};
