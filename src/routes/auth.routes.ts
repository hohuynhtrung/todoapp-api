import { Router } from "express";
import * as c from "../controllers/auth.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";

const router = Router();

router.post("/register", c.register);
router.post("/verify-email", c.verifyEmail);
router.post("/resend-verification", c.resendVerification);
router.post("/login", c.login);
router.post("/forgot-password", c.forgotPassword);
router.post("/reset-password", c.resetPassword);
router.get("/me", requireAuth, c.me);
router.post("/refresh", c.refresh);
router.post("/logout", c.logout);
router.post("/logout-all", requireAuth, c.logoutAll);

export default router;
