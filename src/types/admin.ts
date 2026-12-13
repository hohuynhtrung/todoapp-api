// src/types/admin.ts
export type AdminContext = {
  userId: string;
  sessionId: string;
  name: string;
  email: string;
  roleId: string;
  twoFactor: boolean;
  permissions: ReadonlySet<string>;
};
