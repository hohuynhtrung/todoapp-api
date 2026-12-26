import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { shareService } from "../services/share.service.js";
import { ok } from "../utils/respond.js";

const reportBody = z
  .object({
    category: z.enum(["spam", "abuse", "inappropriate", "illegal", "other"]),
    details: z.string().trim().max(500).default(""),
    taskId: z.string().min(1).max(100).optional(),
  })
  .refine((v) => v.category !== "other" || v.details.length >= 5, {
    message: "Hãy mô tả lý do",
    path: ["details"],
  });

const router = Router();

// Chủ project bật, tắt chia sẻ
router.get("/projects/:id/share", requireAuth, async (req, res) =>
  ok(res, await shareService.getState(req.userId!, String(req.params.id))),
);
router.post("/projects/:id/share", requireAuth, async (req, res) =>
  ok(res, await shareService.enable(req.userId!, String(req.params.id))),
);
router.delete("/projects/:id/share", requireAuth, async (req, res) =>
  ok(res, await shareService.disable(req.userId!, String(req.params.id))),
);

// Công khai
router.get("/shared/:token", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow"); // không cho công cụ tìm kiếm lập chỉ mục
  ok(res, await shareService.view(String(req.params.token)));
});

// Cần đăng nhập để báo cáo
router.post("/shared/:token/report", requireAuth, async (req, res) => {
  await shareService.report(
    String(req.params.token),
    req.userId!,
    reportBody.parse(req.body),
    req,
  );
  ok(res, null, 201);
});

export default router;
