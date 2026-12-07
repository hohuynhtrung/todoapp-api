import type { Request, Response } from "express";
import { sectionService } from "../services/section.service.js";
import {
  createSectionSchema,
  reorderSectionsSchema,
  updateSectionSchema,
} from "../validators/section.validator.js";

const ok = (res: Response, data: unknown = null, status = 200) =>
  res.status(status).json({ success: true, data });

export const list = async (req: Request, res: Response) => {
  ok(res, { sections: await sectionService.list(req.userId!) });
};

export const create = async (req: Request, res: Response) => {
  const input = createSectionSchema.parse(req.body);
  ok(res, { section: await sectionService.create(req.userId!, input) }, 201);
};

export const update = async (req: Request, res: Response) => {
  const input = updateSectionSchema.parse(req.body);
  ok(res, {
    section: await sectionService.update(
      req.userId!,
      String(req.params.id),
      input,
    ),
  });
};

export const remove = async (req: Request, res: Response) => {
  await sectionService.remove(req.userId!, String(req.params.id));
  ok(res);
};

export const reorder = async (req: Request, res: Response) => {
  const { projectId, orderedIds } = reorderSectionsSchema.parse(req.body);
  await sectionService.reorder(req.userId!, projectId, orderedIds);
  ok(res);
};
