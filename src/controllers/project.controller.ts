import type { Request, Response } from "express";
import { projectService } from "../services/project.service.js";
import {
  createProjectSchema,
  updateProjectSchema,
} from "../validators/project.validator.js";
import { reorderSchema } from "../validators/reorder.validator.js";

const ok = (res: Response, data: unknown = null, status = 200) =>
  res.status(status).json({ success: true, data });

export const list = async (req: Request, res: Response) => {
  ok(res, { projects: await projectService.list(req.userId!) });
};

export const create = async (req: Request, res: Response) => {
  const input = createProjectSchema.parse(req.body);
  ok(res, { project: await projectService.create(req.userId!, input) }, 201);
};

export const update = async (req: Request, res: Response) => {
  const patch = updateProjectSchema.parse(req.body);
  ok(res, {
    project: await projectService.update(
      req.userId!,
      String(req.params.id),
      patch,
    ),
  });
};

export const remove = async (req: Request, res: Response) => {
  await projectService.remove(req.userId!, String(req.params.id));
  ok(res);
};

export const reorder = async (req: Request, res: Response) => {
  const { orderedIds } = reorderSchema.parse(req.body);
  await projectService.reorder(req.userId!, orderedIds);
  ok(res);
};
