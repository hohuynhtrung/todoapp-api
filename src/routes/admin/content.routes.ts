import { Router } from "express";
import { requirePermission } from "../../middlewares/admin-auth.middleware.js";
import { actorOf } from "../../services/audit.service.js";
import { contentService } from "../../services/content.service.js";
import { ok } from "../../utils/respond.js";
import {
  listContentProjectsQuery,
  listContentTasksQuery,
  moderationReasonSchema,
} from "../../validators/admin.validator.js";

const router = Router();
const view = requirePermission("content:view");
const moderate = requirePermission("content:moderate");

router.get("/tasks", view, async (req, res) =>
  ok(
    res,
    await contentService.listTasks(listContentTasksQuery.parse(req.query)),
  ),
);
router.get("/projects", view, async (req, res) =>
  ok(
    res,
    await contentService.listProjects(
      listContentProjectsQuery.parse(req.query),
    ),
  ),
);

router.get("/tasks/:id", view, async (req, res) =>
  ok(res, {
    item: await contentService.getTask(
      String(req.params.id),
      actorOf(req),
      req,
    ),
  }),
);
router.get("/projects/:id", view, async (req, res) =>
  ok(res, {
    item: await contentService.getProject(
      String(req.params.id),
      actorOf(req),
      req,
    ),
  }),
);

// Ẩn, khôi phục, xóa: cùng một dạng cho task và project
for (const [path, kind] of [
  ["tasks", "task"],
  ["projects", "project"],
] as const) {
  router.post(`/${path}/:id/redact`, moderate, async (req, res) => {
    const { reason } = moderationReasonSchema.parse(req.body);
    await contentService.moderate(
      kind,
      "redact",
      String(req.params.id),
      reason,
      actorOf(req),
      req,
    );
    ok(res);
  });
  router.post(`/${path}/:id/restore`, moderate, async (req, res) => {
    await contentService.moderate(
      kind,
      "restore",
      String(req.params.id),
      null,
      actorOf(req),
      req,
    );
    ok(res);
  });
  router.post(`/${path}/:id/delete`, moderate, async (req, res) => {
    const { reason } = moderationReasonSchema.parse(req.body);
    await contentService.moderate(
      kind,
      "delete",
      String(req.params.id),
      reason,
      actorOf(req),
      req,
    );
    ok(res);
  });
}

export default router;
