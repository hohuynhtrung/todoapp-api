import type { Request, Response } from "express";
import { taskService } from "../services/task.service.js";
import {
  createTaskSchema,
  listTasksQuerySchema,
  updateTaskSchema,
} from "../validators/task.validator.js";
import { reorderSchema } from "../validators/reorder.validator.js";
import { reorderTasksSchema } from "../validators/reorder.validator.js";

const ok = (res: Response, data: unknown = null, status = 200) =>
  res.status(status).json({ success: true, data });

export const list = async (req: Request, res: Response) => {
  const q = listTasksQuerySchema.parse(req.query);
  if (q.completed === "true") {
    ok(
      res,
      await taskService.listCompleted(req.userId!, {
        limit: q.limit,
        cursor: q.cursor,
        projectId: q.projectId,
        from: q.from,
        to: q.to,
      }),
    );
  } else {
    ok(res, { tasks: await taskService.list(req.userId!), nextCursor: null });
  }
};

export const create = async (req: Request, res: Response) => {
  const input = createTaskSchema.parse(req.body);
  ok(res, { task: await taskService.create(req.userId!, input) }, 201);
};

export const update = async (req: Request, res: Response) => {
  const patch = updateTaskSchema.parse(req.body);
  ok(res, {
    task: await taskService.update(req.userId!, String(req.params.id), patch),
  });
};

export const remove = async (req: Request, res: Response) => {
  await taskService.remove(req.userId!, String(req.params.id));
  ok(res);
};

export const reorder = async (req: Request, res: Response) => {
  const { orderedIds, container } = reorderTasksSchema.parse(req.body);
  await taskService.reorder(req.userId!, orderedIds, container);
  ok(res);
};
