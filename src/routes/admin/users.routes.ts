import { Router } from "express";
import { requirePermission } from "../../middlewares/admin-auth.middleware.js";
import { actorOf } from "../../services/audit.service.js";
import { adminUserService } from "../../services/admin-user.service.js";
import { ok } from "../../utils/respond.js";
import {
  changeRoleSchema,
  idsSchema,
  inviteSchema,
  listUsersQuery,
} from "../../validators/admin.validator.js";

const router = Router();

router.get("/", requirePermission("users:view"), async (req, res) =>
  ok(res, await adminUserService.list(listUsersQuery.parse(req.query))),
);

router.post("/invite", requirePermission("users:invite"), async (req, res) => {
  const { email, roleId } = inviteSchema.parse(req.body);
  ok(
    res,
    { user: await adminUserService.invite(email, roleId, actorOf(req), req) },
    201,
  );
});

// Thao tác hàng loạt: trả về { done: [id], skipped: [{ id, reason }] }
router.post("/lock", requirePermission("users:lock"), async (req, res) => {
  const { ids } = idsSchema.parse(req.body);
  ok(res, await adminUserService.lock(ids, actorOf(req), req));
});

router.post("/unlock", requirePermission("users:lock"), async (req, res) => {
  const { ids } = idsSchema.parse(req.body);
  ok(res, await adminUserService.unlock(ids, actorOf(req), req));
});

router.post("/delete", requirePermission("users:delete"), async (req, res) => {
  const { ids } = idsSchema.parse(req.body);
  ok(res, await adminUserService.remove(ids, actorOf(req), req));
});

router.get("/:id", requirePermission("users:view"), async (req, res) =>
  ok(res, { user: await adminUserService.get(String(req.params.id)) }),
);

router.post(
  "/:id/resend-invite",
  requirePermission("users:invite"),
  async (req, res) => {
    await adminUserService.resendInvite(String(req.params.id), actorOf(req));
    ok(res);
  },
);

router.patch("/:id/role", requirePermission("users:edit"), async (req, res) => {
  const { roleId } = changeRoleSchema.parse(req.body);
  ok(res, {
    user: await adminUserService.changeRole(
      String(req.params.id),
      roleId,
      actorOf(req),
      req,
    ),
  });
});

export default router;
