import { Router } from "express";
import { adminDashboardService } from "../../services/admin-dashboard.service.js";
import { ok } from "../../utils/respond.js";
import { dashboardQuery } from "../../validators/admin.validator.js";

const router = Router();

router.get("/", async (req, res) => {
  const { tzOffset } = dashboardQuery.parse(req.query);
  ok(res, await adminDashboardService.get(tzOffset));
});

export default router;
