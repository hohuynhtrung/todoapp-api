import { Router } from "express";
import { requirePermission } from "../../middlewares/admin-auth.middleware.js";
import { auditService } from "../../services/audit.service.js";
import { ok } from "../../utils/respond.js";
import { listAuditQuery } from "../../validators/admin.validator.js";

const router = Router();

router.get("/", requirePermission("audit:view"), async (req, res) =>
  ok(res, await auditService.list(listAuditQuery.parse(req.query))),
);

router.get("/actors", requirePermission("audit:view"), async (_req, res) =>
  ok(res, { actors: await auditService.listActors() }),
);

// Xuất đúng các sự kiện đang lọc (tối đa 10.000 dòng)
router.get("/export", requirePermission("audit:export"), async (req, res) => {
  const csv = await auditService.exportCsv(listAuditQuery.parse(req.query));
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="audit-logs-${day}.csv"`,
  );
  res.send(`\uFEFF${csv}`); // BOM giúp Excel đọc đúng tiếng Việt
});

export default router;
