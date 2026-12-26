import { Router } from "express";
import { requirePermission } from "../../middlewares/admin-auth.middleware.js";
import { actorOf } from "../../services/audit.service.js";
import { reportService } from "../../services/report.service.js";
import { ok } from "../../utils/respond.js";
import {
  flagSchema,
  listReportsQuery,
  resolveReportSchema,
} from "../../validators/admin.validator.js";

const router = Router();
const view = requirePermission("content:view");
const moderate = requirePermission("content:moderate");

router.get("/", view, async (req, res) =>
  ok(res, await reportService.list(listReportsQuery.parse(req.query))),
);

// Gắn cờ: ai xem được nội dung cũng gắn cờ được (kể cả người không có quyền xử lý)
router.post("/", view, async (req, res) => {
  await reportService.flag(flagSchema.parse(req.body), actorOf(req), req);
  ok(res, null, 201);
});

router.get("/:id", view, async (req, res) =>
  ok(res, {
    report: await reportService.get(String(req.params.id), actorOf(req), req),
  }),
);

router.post("/:id/claim", moderate, async (req, res) => {
  await reportService.claim(String(req.params.id), actorOf(req), req);
  ok(res);
});

router.post("/:id/resolve", moderate, async (req, res) => {
  const { outcome, note } = resolveReportSchema.parse(req.body);
  await reportService.resolve(
    String(req.params.id),
    outcome,
    note,
    actorOf(req),
    req,
  );
  ok(res);
});

export default router;
