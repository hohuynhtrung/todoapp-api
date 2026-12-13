export type PermissionGroup = {
  id: string;
  label: string;
  permissions: { key: string; label: string; description: string }[];
};

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    id: "users",
    label: "Users",
    permissions: [
      {
        key: "users:view",
        label: "View users",
        description: "See the user list and user details.",
      },
      {
        key: "users:invite",
        label: "Invite users",
        description: "Send invitations to new users.",
      },
      {
        key: "users:edit",
        label: "Edit users",
        description: "Change a user’s role and profile.",
      },
      {
        key: "users:lock",
        label: "Lock and unlock users",
        description: "Block or restore a user’s ability to sign in.",
      },
      {
        key: "users:delete",
        label: "Delete users",
        description: "Permanently remove user accounts.",
      },
    ],
  },
  {
    id: "roles",
    label: "Roles & permissions",
    permissions: [
      {
        key: "roles:view",
        label: "View roles",
        description: "See roles and what each role can do.",
      },
      {
        key: "roles:manage",
        label: "Manage roles",
        description:
          "Create, edit and delete roles, and change their permissions.",
      },
    ],
  },
  {
    id: "audit",
    label: "Audit logs",
    permissions: [
      {
        key: "audit:view",
        label: "View audit logs",
        description: "See who changed what, and when.",
      },
      {
        key: "audit:export",
        label: "Export audit logs",
        description: "Download audit logs as a file.",
      },
    ],
  },
  {
    id: "content",
    label: "Content",
    permissions: [
      {
        key: "content:view",
        label: "View all content",
        description: "See every user’s projects and tasks.",
      },
      {
        key: "content:moderate",
        label: "Moderate content",
        description: "Edit or remove other users’ content.",
      },
    ],
  },
  {
    id: "settings",
    label: "Settings",
    permissions: [
      {
        key: "settings:view",
        label: "View settings",
        description: "See system settings.",
      },
      {
        key: "settings:manage",
        label: "Manage settings",
        description: "Change system settings.",
      },
    ],
  },
];

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.permissions);
export const ALL_PERMISSION_KEYS = ALL_PERMISSIONS.map((p) => p.key);
export const PERMISSION_LABELS: Record<string, string> = Object.fromEntries(
  ALL_PERMISSIONS.map((p) => [p.key, p.label]),
);

export const SUPER_ADMIN_ROLE_ID = "super_admin";
export const DEFAULT_ROLE_ID = "member";
export const ROLE_COLORS = [
  "brand",
  "orange",
  "warning",
  "success",
  "info",
  "violet",
  "neutral",
] as const;
