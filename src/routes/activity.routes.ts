import { Router } from "express";
import * as c from "../controllers/activity.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(requireAuth);
router.get("/", c.list);

export default router;
