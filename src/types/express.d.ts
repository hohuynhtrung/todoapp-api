// src/types/express.d.ts (thay toàn bộ)
import type { AdminContext } from "./admin.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string; // người dùng của ứng dụng Todoist (requireAuth)
      admin?: AdminContext; // người đang dùng admin console (requireAdmin)
    }
  }
}
export {};
