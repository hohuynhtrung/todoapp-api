import { Router } from "express";
import * as c from "../controllers/settings.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();
router.use(requireAuth);
router.get("/", c.get);
router.patch("/", c.update);
router.post("/test-email", c.testEmail);

export default router;
