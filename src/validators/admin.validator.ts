import { z } from "zod";
import { ALL_PERMISSION_KEYS, ROLE_COLORS } from "../config/permissions.js";

const email = z.string().trim().toLowerCase().email("Email không hợp lệ");
const id = z.string().min(1).max(100);
const code = z.string().regex(/^\d{6}$/, "Mã gồm 6 chữ số");
const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày phải có dạng YYYY-MM-DD");
const password = z.string().min(1).max(72); // bcrypt chỉ xét 72 byte đầu

const paging = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
};

const reportCategory = z.enum([
  "spam",
  "abuse",
  "inappropriate",
  "illegal",
  "other",
]);

// ----- Đăng nhập, tài khoản của chính mình -----
export const loginSchema = z.object({ email, password });
export const verifyTwoFactorSchema = z.object({
  mfaToken: z.string().min(1),
  code,
});
export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Tên tối thiểu 2 ký tự").max(60),
});
export const changePasswordSchema = z.object({
  currentPassword: password,
  newPassword: password,
});
export const enableTwoFactorSchema = z.object({ code });
export const disableTwoFactorSchema = z.object({ password });

// ----- Người dùng -----
export const listUsersQuery = z.object({
  q: z.string().trim().max(100).default(""),
  role: z.string().max(100).optional(),
  status: z.enum(["active", "pending", "locked"]).optional(),
  sort: z.enum(["name", "lastSignInAt"]).default("lastSignInAt"),
  order: z.enum(["asc", "desc"]).default("desc"),
  ...paging,
});
export const inviteSchema = z.object({ email, roleId: id });
export const changeRoleSchema = z.object({ roleId: id });
export const idsSchema = z.object({ ids: z.array(id).min(1).max(200) });

// ----- Vai trò -----
const roleFields = {
  name: z.string().trim().min(1, "Tên vai trò không được để trống").max(40),
  description: z.string().trim().max(120).default(""),
  color: z.enum(ROLE_COLORS),
};
export const createRoleSchema = z.object({
  ...roleFields,
  copyFrom: id.nullable().default(null),
});
export const updateRoleSchema = z.object(roleFields);
export const permissionChangesSchema = z.object({
  changes: z.record(
    id,
    z
      .array(z.enum(ALL_PERMISSION_KEYS as [string, ...string[]]))
      .max(ALL_PERMISSION_KEYS.length),
  ),
});

// ----- Nhật ký -----
export const listAuditQuery = z.object({
  q: z.string().trim().max(100).default(""),
  category: z
    .enum([
      "user",
      "role",
      "permission",
      "security",
      "settings",
      "content",
      "report",
    ])
    .optional(),
  actor: z.string().max(100).optional(), // id người thực hiện, hoặc "system"
  from: isoDay.optional(),
  to: isoDay.optional(),
  tzOffset: z.coerce.number().int().min(-840).max(840).default(0), // new Date().getTimezoneOffset() của trình duyệt
  order: z.enum(["newest", "oldest"]).default("newest"),
  ...paging,
});

// ----- Cài đặt hệ thống và bảng điều khiển -----
export const updateSettingsSchema = z
  .object({
    passwordMinLength: z.number().int().min(8).max(64),
    passwordRequireNumber: z.boolean(),
    passwordRequireSymbol: z.boolean(),
    requireTwoFactorForAdmins: z.boolean(),
    sessionTimeoutMinutes: z.number().int().min(5).max(10_080),
    maxFailedSignIns: z.number().int().min(3).max(20),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Không có gì để cập nhật");

export const dashboardQuery = z.object({
  tzOffset: z.coerce.number().int().min(-840).max(840).default(0),
});

export type ListUsersQuery = z.infer<typeof listUsersQuery>;
export type ListAuditQuery = z.infer<typeof listAuditQuery>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

// ----- Nội dung người dùng -----
const triState = z.enum(["true", "false"]).optional();

export const listContentTasksQuery = z.object({
  q: z.string().trim().max(100).default(""),
  owner: id.optional(), // id người sở hữu
  project: z.string().min(1).max(100).optional(), // id project, hoặc "inbox"
  status: z.enum(["open", "completed"]).optional(),
  priority: z.coerce.number().int().min(1).max(4).optional(),
  moderated: triState, // true = đã bị ẩn, false = chưa
  sort: z.enum(["newest", "oldest"]).default("newest"),
  ...paging,
});

export const listContentProjectsQuery = z.object({
  q: z.string().trim().max(100).default(""),
  owner: id.optional(),
  moderated: triState,
  sort: z.enum(["newest", "oldest"]).default("newest"),
  ...paging,
});

// Lý do bắt buộc: chủ sở hữu sẽ đọc được trong thông báo
export const moderationReasonSchema = z.object({
  reason: z.string().trim().min(5, "Lý do tối thiểu 5 ký tự").max(300),
});

export const listReportsQuery = z.object({
  q: z.string().trim().max(100).default(""),
  status: z
    .enum(["active", "open", "in_review", "resolved", "dismissed", "all"])
    .default("active"),
  category: reportCategory.optional(),
  source: z.enum(["user", "staff"]).optional(),
  sort: z.enum(["newest", "oldest"]).default("oldest"), // hàng đợi: cũ nhất xử lý trước
  ...paging,
});

export const flagSchema = z
  .object({
    kind: z.enum(["task", "project"]),
    id,
    category: reportCategory,
    details: z.string().trim().max(500).default(""),
  })
  .refine((v) => v.category !== "other" || v.details.length >= 5, {
    message: "Hãy mô tả lý do",
    path: ["details"],
  });

export const resolveReportSchema = z
  .object({
    outcome: z.enum(["hide", "delete", "dismiss", "resolve"]),
    note: z.string().trim().max(300).default(""),
  })
  .refine(
    (v) =>
      (v.outcome !== "hide" && v.outcome !== "delete") || v.note.length >= 5,
    {
      message: "Lý do tối thiểu 5 ký tự",
      path: ["note"],
    },
  );

export type ListReportsQuery = z.infer<typeof listReportsQuery>;
export type ListContentTasksQuery = z.infer<typeof listContentTasksQuery>;
export type ListContentProjectsQuery = z.infer<typeof listContentProjectsQuery>;
