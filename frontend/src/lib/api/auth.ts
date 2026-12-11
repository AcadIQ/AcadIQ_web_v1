import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";

export type AppRole = "admin" | "owner" | "reviewer" | "viewer" | "guest" | string;

export interface AuthMeResponse {
  user_id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_slug: string;
  tenant_tier: string;
  tenant_status: string;
  full_name: string;
  email: string;
  role: AppRole;
  active: boolean;
  permissions: { action: string; resource: string }[];
}

export interface AuthApiResult<T> {
  ok: boolean;
  status?: number;
  data?: T;
  error?: string;
}

export interface ResolveLoginInput {
  username: string;
  institutionSlug?: string;
  turnstileToken?: string | null;
}

export interface ResolveLoginResponse {
  email: string;
}

async function parseError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: unknown;
      message?: unknown;
    };
    if (typeof body.error === "string" && body.error.trim()) {
      return body.error;
    }
    if (typeof body.message === "string" && body.message.trim()) {
      return body.message;
    }
  } catch {
    // Ignore non-JSON error responses.
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * Resolves an institutional username (+ optional tenant slug) to its email
 * via POST /api/v1/auth/resolve-login prior to Supabase password sign-in.
 */
export async function resolveLoginWithApi(
  input: ResolveLoginInput,
): Promise<AuthApiResult<ResolveLoginResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      error: "Authentication service is currently unavailable.",
    };
  }

  const payload: Record<string, string> = {
    identifier: input.username.trim(),
    username: input.username.trim(),
  };
  if (input.institutionSlug?.trim()) {
    payload.tenant_slug = input.institutionSlug.trim();
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/auth/resolve-login`, {
      method: "POST",
      headers: buildAuthHeaders(null, true),
      cache: "no-store",
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: await parseError(response),
      };
    }

    const body = (await response.json()) as {
      email?: unknown;
      data?: { email?: unknown };
    };
    const resolvedEmail =
      typeof body.email === "string"
        ? body.email.trim()
        : typeof body.data?.email === "string"
          ? body.data.email.trim()
          : "";

    if (!resolvedEmail) {
      return {
        ok: false,
        status: response.status,
        error: "Unable to resolve institutional email for this username.",
      };
    }

    return {
      ok: true,
      status: response.status,
      data: { email: resolvedEmail },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Fetches the authenticated user's authoritative server role & tenant profile
 * from GET /api/v1/auth/me.
 */
export async function fetchAuthMe(
  accessToken: string,
): Promise<AuthApiResult<AuthMeResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      error: "Authentication service is currently unavailable.",
    };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: "GET",
      headers: buildAuthHeaders(accessToken),
      cache: "no-store",
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: await parseError(response),
      };
    }

    const data = (await response.json()) as AuthMeResponse;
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
