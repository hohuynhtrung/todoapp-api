// notification.routes.ts
import { Router } from "express";
import * as c from "../controllers/notification.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();
router.use(requireAuth);
router.get("/", c.list);
router.post("/read-all", c.markAllRead);
router.patch("/:id/read", c.markRead);

export default router;
