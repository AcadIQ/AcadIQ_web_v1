import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";

export type AppRole = "admin" | "owner" | "reviewer" | "viewer" | "guest";

export type InviteStatus = "pending" | "sent" | "failed" | "accepted";

export interface AdminUserRecord {
  id: string;
  full_name: string;
  username?: string | null;
  email: string;
  role: AppRole;
  is_admin: boolean;
  is_apex_admin: boolean;
  active: boolean;
  must_change_password: boolean;
  temp_password_expires_at: string | null;
  invite_status: InviteStatus;
  invite_seq: number;
  password_changed_at: string | null;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateAdminUserInput {
  full_name: string;
  email: string;
  username?: string;
  role: AppRole;
  is_admin?: boolean;
}

export interface CreateAdminUserResponse {
  user: AdminUserRecord;
  invite: {
    status: InviteStatus;
    expires_at: string;
  };
  warnings?: string[];
}

export interface ListAdminUsersResponse {
  items: AdminUserRecord[];
  next_cursor?: string;
}

export interface UpdateAdminUserInput {
  full_name?: string;
  role?: AppRole;
  active?: boolean;
}

export interface ResendInviteResponse {
  invite: {
    status: InviteStatus;
    expires_at: string;
  };
  warnings?: string[];
}

export interface UsersApiResult<T> {
  ok: boolean;
  status?: number;
  data?: T;
  errorCode?: string;
  error?: string;
}

const ADMIN_USERS_BASE_PATH = "/api/v1/admin/users";

async function parseUsersApiError(
  response: Response,
): Promise<{ errorCode?: string; error: string }> {
  try {
    const body = (await response.json()) as {
      error?: unknown;
      message?: unknown;
    };
    const errorCode =
      typeof body.error === "string" && body.error.trim()
        ? body.error.trim()
        : undefined;
    const message =
      typeof body.message === "string" && body.message.trim()
        ? body.message.trim()
        : undefined;
    return {
      errorCode,
      error:
        message ??
        errorCode ??
        (response.statusText || `HTTP ${response.status}`),
    };
  } catch {
    return {
      error: response.statusText || `HTTP ${response.status}`,
    };
  }
}

/**
 * Lists tenant users for the Apex Admin console via GET /api/v1/admin/users.
 */
export async function listAdminUsers(
  accessToken: string,
  limit?: number,
  cursor?: string,
): Promise<UsersApiResult<ListAdminUsersResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  const params = new URLSearchParams();
  if (typeof limit === "number" && Number.isFinite(limit) && limit > 0) {
    params.set("limit", String(Math.floor(limit)));
  }
  const trimmedCursor = cursor?.trim();
  if (trimmedCursor) {
    params.set("cursor", trimmedCursor);
  }
  const query = params.toString();
  const endpoint = `${baseUrl}${ADMIN_USERS_BASE_PATH}${query ? `?${query}` : ""}`;

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: buildAuthHeaders(accessToken),
      cache: "no-store",
    });

    if (!response.ok) {
      const parsed = await parseUsersApiError(response);
      return {
        ok: false,
        status: response.status,
        errorCode: parsed.errorCode,
        error: parsed.error,
      };
    }

    const data = (await response.json()) as ListAdminUsersResponse;
    return {
      ok: true,
      status: response.status,
      data: {
        items: Array.isArray(data.items) ? data.items : [],
        ...(typeof data.next_cursor === "string" && data.next_cursor
          ? { next_cursor: data.next_cursor }
          : {}),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Provisions a new user and dispatches an initial temporary-password invite
 * via POST /api/v1/admin/users.
 */
export async function createAdminUser(
  accessToken: string,
  input: CreateAdminUserInput,
): Promise<UsersApiResult<CreateAdminUserResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  const payload: CreateAdminUserInput = {
    full_name: input.full_name.trim(),
    email: input.email.trim(),
    role: input.role,
    is_admin: input.is_admin ?? input.role === "admin",
  };
  const trimmedUsername = input.username?.trim();
  if (trimmedUsername) {
    payload.username = trimmedUsername;
  }

  try {
    const response = await fetch(`${baseUrl}${ADMIN_USERS_BASE_PATH}`, {
      method: "POST",
      headers: buildAuthHeaders(accessToken, true),
      cache: "no-store",
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const parsed = await parseUsersApiError(response);
      return {
        ok: false,
        status: response.status,
        errorCode: parsed.errorCode,
        error: parsed.error,
      };
    }

    const data = (await response.json()) as CreateAdminUserResponse;
    return {
      ok: true,
      status: response.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Updates a user's full_name, role, or active flag via PATCH /api/v1/admin/users/{id}.
 */
export async function updateAdminUser(
  accessToken: string,
  userId: string,
  patch: UpdateAdminUserInput,
): Promise<UsersApiResult<AdminUserRecord>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  const payload: UpdateAdminUserInput = {};
  if (patch.full_name !== undefined) {
    payload.full_name = patch.full_name.trim();
  }
  if (patch.role !== undefined) {
    payload.role = patch.role;
  }
  if (patch.active !== undefined) {
    payload.active = patch.active;
  }

  try {
    const response = await fetch(
      `${baseUrl}${ADMIN_USERS_BASE_PATH}/${encodeURIComponent(userId)}`,
      {
        method: "PATCH",
        headers: buildAuthHeaders(accessToken, true),
        cache: "no-store",
        body: JSON.stringify(payload),
      },
    );

    if (!response.ok) {
      const parsed = await parseUsersApiError(response);
      return {
        ok: false,
        status: response.status,
        errorCode: parsed.errorCode,
        error: parsed.error,
      };
    }

    const data = (await response.json()) as AdminUserRecord;
    return {
      ok: true,
      status: response.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Generates a fresh temporary password and re-sends the onboarding email
 * via POST /api/v1/admin/users/{id}/resend-invite.
 */
export async function resendAdminUserInvite(
  accessToken: string,
  userId: string,
): Promise<UsersApiResult<ResendInviteResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  try {
    const response = await fetch(
      `${baseUrl}${ADMIN_USERS_BASE_PATH}/${encodeURIComponent(userId)}/resend-invite`,
      {
        method: "POST",
        headers: buildAuthHeaders(accessToken),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      const parsed = await parseUsersApiError(response);
      return {
        ok: false,
        status: response.status,
        errorCode: parsed.errorCode,
        error: parsed.error,
      };
    }

    const data = (await response.json()) as ResendInviteResponse;
    return {
      ok: true,
      status: response.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}
