// settings.routes.ts
import { Router } from "express";
import * as c from "../controllers/settings.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();
router.use(requireAuth);
router.patch("/", c.update);

export default router;
