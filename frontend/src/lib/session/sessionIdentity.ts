export const SESSION_IDENTITY_STORAGE_KEY = "acadiq_session_identity_v1";

/**
 * Reads the persisted `user_id:tenant_id` (or `user_id`) identity marker
 * from localStorage, returning null when unavailable or unset.
 */
export function readSessionIdentity(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const value = window.localStorage.getItem(SESSION_IDENTITY_STORAGE_KEY);
    return value && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Persists the active session identity key (`user_id:tenant_id`) in localStorage
 * to detect cross-user or cross-tenant transitions across reloads.
 */
export function writeSessionIdentity(identity: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SESSION_IDENTITY_STORAGE_KEY, identity);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

/**
 * Removes the persisted session identity marker from localStorage.
 */
export function clearSessionIdentity(): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.removeItem(SESSION_IDENTITY_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
