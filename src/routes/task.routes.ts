import { Router } from "express";
import * as c from "../controllers/task.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();

router.use(requireAuth); // mọi route task đều cần đăng nhập

router.get("/", c.list);
router.post("/", c.create);
router.patch("/:id", c.update);
router.delete("/:id", c.remove);
router.put("/reorder", c.reorder);

export default router;
