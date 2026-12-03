import { Router } from "express";
import * as c from "../controllers/project.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(requireAuth);

router.get("/", c.list);
router.post("/", c.create);
router.patch("/:id", c.update);
router.delete("/:id", c.remove);
router.put("/reorder", c.reorder);

export default router;
