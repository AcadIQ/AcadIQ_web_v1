export type Module1Role = "admin" | "owner" | "reviewer" | "viewer" | "guest";

const ADMIN_PATH = "/dashboard/admin";
/** Pages that make no sense as a place to come back to after sign-in. */
const NO_RETURN_PATHS = ["/login", "/auth", "/access-denied"];

function isUnder(path: string, parent: string): boolean {
  return (
    path === parent ||
    path.startsWith(`${parent}/`) ||
    path.startsWith(`${parent}?`)
  );
}

export function getRoleHomePath(role: Module1Role | null): string {
  return role === "admin" ? ADMIN_PATH : "/home";
}

/** Accepts only a path on this site, so a crafted link cannot send people elsewhere. */
export function getSafeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value === "/") return null;
  if (value.startsWith("//") || value.includes("\\")) return null;
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) < 0x20) return null;
  }
  const url = new URL(value, "https://acadiq.invalid");
  if (url.origin !== "https://acadiq.invalid") return null;
  const path = `${url.pathname}${url.search}`;
  if (path.startsWith("//")) return null;
  return NO_RETURN_PATHS.some((blocked) => isUnder(path, blocked)) ? null : path;
}

/** The sign-in address that brings the person back to the page they are on now. */
export function buildLoginPath(reason?: string): string {
  if (typeof window === "undefined") return "/login";
  const { pathname, search } = window.location;
  const params = new URLSearchParams(pathname === "/login" ? search : "");
  if (reason) params.set("reason", reason);
  const next = getSafeNextPath(`${pathname}${search}`);
  if (next) params.set("next", next);
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}

/** Where to go after sign-in: the page the person came from if their role may open it. */
export function resolvePostLoginPath(
  role: Module1Role | null,
  next: string | null | undefined,
): string {
  const safeNext = getSafeNextPath(next);
  if (!safeNext || (role !== "admin" && isUnder(safeNext, ADMIN_PATH))) {
    return getRoleHomePath(role);
  }
  return safeNext;
}
