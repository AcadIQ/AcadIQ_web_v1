import type { AppRole } from "@/lib/api/users";

/** Roles that may be given to an account. Older roles still work but cannot be given out. */
export const ASSIGNABLE_ROLES = ["admin", "owner"] as const satisfies readonly AppRole[];

export const DEFAULT_ASSIGNABLE_ROLE: AppRole = "owner";

const ROLE_LABELS: Record<AppRole, string> = {
  admin: "Admin",
  owner: "Owner",
  reviewer: "Reviewer",
  viewer: "Viewer",
  guest: "Guest",
};

export interface RoleOption {
  value: AppRole;
  label: string;
}

export const ASSIGNABLE_ROLE_OPTIONS: RoleOption[] = ASSIGNABLE_ROLES.map(
  (value) => ({ value, label: ROLE_LABELS[value] }),
);

/** Every role an account can still have. Use for display and filters only. */
export const ALL_ROLE_OPTIONS: RoleOption[] = (
  Object.keys(ROLE_LABELS) as AppRole[]
).map((value) => ({ value, label: ROLE_LABELS[value] }));

export function isAssignableRole(role: string): boolean {
  return (ASSIGNABLE_ROLES as readonly string[]).includes(role);
}

export function getRoleLabel(role: string | null | undefined): string {
  if (!role) return "Unknown";
  return ROLE_LABELS[role as AppRole] ?? role;
}
