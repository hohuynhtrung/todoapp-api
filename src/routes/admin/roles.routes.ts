import { Router } from "express";
import { requirePermission } from "../../middlewares/admin-auth.middleware.js";
import { adminRoleService } from "../../services/admin-role.service.js";
import { actorOf } from "../../services/audit.service.js";
import { ok } from "../../utils/respond.js";
import {
  createRoleSchema,
  permissionChangesSchema,
  updateRoleSchema,
} from "../../validators/admin.validator.js";

const router = Router();

router.get("/", requirePermission("roles:view"), async (_req, res) =>
  ok(res, { roles: await adminRoleService.list() }),
);

router.post("/", requirePermission("roles:manage"), async (req, res) => {
  const input = createRoleSchema.parse(req.body);
  ok(
    res,
    { role: await adminRoleService.create(input, actorOf(req), req) },
    201,
  );
});

// Lưu ma trận quyền (đặt trước "/:id" để "permissions" không bị hiểu là một id)
router.put(
  "/permissions",
  requirePermission("roles:manage"),
  async (req, res) => {
    const { changes } = permissionChangesSchema.parse(req.body);
    ok(res, {
      roles: await adminRoleService.setPermissions(
        changes,
        actorOf(req),
        req.admin!.roleId,
        req,
      ),
    });
  },
);

router.patch("/:id", requirePermission("roles:manage"), async (req, res) => {
  const input = updateRoleSchema.parse(req.body);
  ok(res, {
    role: await adminRoleService.update(
      String(req.params.id),
      input,
      actorOf(req),
      req,
    ),
  });
});

router.delete("/:id", requirePermission("roles:manage"), async (req, res) => {
  await adminRoleService.remove(String(req.params.id), actorOf(req), req);
  ok(res);
});

// Danh sách vai trò rút gọn (không có quyền chi tiết), để hiển thị tên vai trò ở các trang khác
router.get("/options", async (_req, res) => {
  const roles = await adminRoleService.list();
  ok(res, {
    roles: roles.map(
      ({ id, name, description, color, isSystem, permissionCount }) => ({
        id,
        name,
        description,
        color,
        isSystem,
        permissionCount,
      }),
    ),
  });
});

export default router;
