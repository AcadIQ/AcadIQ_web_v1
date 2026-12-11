import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";

export type AppRole = "admin" | "owner" | "reviewer" | "viewer" | "guest" | string;

export interface AuthMeResponse {
  user_id: string;
  institution_name: string;
  full_name: string;
  username?: string | null;
  email: string;
  role: AppRole;
  is_admin: boolean;
  is_apex_admin?: boolean;
  active: boolean;
  must_change_password: boolean;
  temp_password_expires_at?: string | null;
  permissions: { action: string; resource: string }[];
}

export interface AuthApiResult<T> {
  ok: boolean;
  status?: number;
  data?: T;
  error?: string;
  errorCode?: string;
  retryAfterSeconds?: number;
  reasons?: string[];
}

export interface LoginInput {
  identifier: string;
  password: string;
  turnstileToken?: string | null;
}

export interface LoginUserDTO {
  id: string;
  email: string;
  full_name: string;
  role: AppRole;
  is_admin: boolean;
}

export type LoginUserSummary = LoginUserDTO;

export interface LoginResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  token_type: string;
  must_change_password: boolean;
  user: LoginUserDTO;
}

interface ParsedErrorDetails {
  error: string;
  errorCode?: string;
  retryAfterSeconds?: number;
  reasons?: string[];
}

async function parseErrorDetails(response: Response): Promise<ParsedErrorDetails> {
  let errorCode: string | undefined;
  let message: string | undefined;
  let retryAfterSeconds: number | undefined;
  let reasons: string[] | undefined;

  try {
    const body = (await response.json()) as {
      error?: unknown;
      message?: unknown;
      retry_after_seconds?: unknown;
      reasons?: unknown;
    };
    if (typeof body.error === "string" && body.error.trim()) {
      errorCode = body.error.trim();
    }
    if (typeof body.message === "string" && body.message.trim()) {
      message = body.message.trim();
    }
    if (
      typeof body.retry_after_seconds === "number" &&
      Number.isFinite(body.retry_after_seconds) &&
      body.retry_after_seconds >= 0
    ) {
      retryAfterSeconds = Math.ceil(body.retry_after_seconds);
    }
    if (Array.isArray(body.reasons)) {
      const validReasons = body.reasons.filter(
        (reason): reason is string =>
          typeof reason === "string" && reason.trim().length > 0,
      );
      if (validReasons.length > 0) {
        reasons = validReasons;
      }
    }
  } catch {
    // Ignore non-JSON error responses.
  }

  if (retryAfterSeconds === undefined) {
    const retryAfterHeader = response.headers.get("Retry-After");
    if (retryAfterHeader) {
      const parsedHeader = Number(retryAfterHeader);
      if (Number.isFinite(parsedHeader) && parsedHeader >= 0) {
        retryAfterSeconds = Math.ceil(parsedHeader);
      }
    }
  }

  return {
    error: message ?? errorCode ?? (response.statusText || `HTTP ${response.status}`),
    errorCode,
    retryAfterSeconds,
    reasons,
  };
}

/**
 * Authenticates a user via POST /api/v1/auth/login with Cloudflare Turnstile
 * verification, returning Supabase session tokens and password-change gate state.
 */
export async function loginWithApi(
  input: LoginInput,
): Promise<AuthApiResult<LoginResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      errorCode: "api_unconfigured",
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  const payload: {
    identifier: string;
    password: string;
    turnstile_token: string;
  } = {
    identifier: input.identifier.trim(),
    password: input.password,
    turnstile_token: input.turnstileToken?.trim() ?? "",
  };

  try {
    const response = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers: buildAuthHeaders(null, true),
      cache: "no-store",
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const details = await parseErrorDetails(response);
      return {
        ok: false,
        status: response.status,
        error: details.error,
        errorCode: details.errorCode,
        retryAfterSeconds: details.retryAfterSeconds,
        reasons: details.reasons,
      };
    }

    const data = (await response.json()) as LoginResponse;
    return {
      ok: true,
      status: response.status,
      data,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: "network_error",
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Fetches the authenticated user's authoritative server role & institutional profile
 * from GET /api/v1/auth/me.
 */
export async function fetchAuthMe(
  accessToken: string,
): Promise<AuthApiResult<AuthMeResponse>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      errorCode: "api_unconfigured",
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: "GET",
      headers: buildAuthHeaders(accessToken),
      cache: "no-store",
    });

    if (!response.ok) {
      const details = await parseErrorDetails(response);
      return {
        ok: false,
        status: response.status,
        error: details.error,
        errorCode: details.errorCode,
        retryAfterSeconds: details.retryAfterSeconds,
        reasons: details.reasons,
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
      errorCode: "network_error",
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Updates the authenticated user's password via POST /api/v1/auth/change-password.
 * Returns 204 No Content on success or weak_password with policy reasons on 400.
 */
export async function changePasswordWithApi(
  accessToken: string,
  newPassword: string,
): Promise<AuthApiResult<void>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      errorCode: "api_unconfigured",
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }

  try {
    const response = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: "POST",
      headers: buildAuthHeaders(accessToken, true),
      cache: "no-store",
      body: JSON.stringify({ new_password: newPassword }),
    });

    if (!response.ok) {
      const details = await parseErrorDetails(response);
      return {
        ok: false,
        status: response.status,
        error: details.error,
        errorCode: details.errorCode,
        retryAfterSeconds: details.retryAfterSeconds,
        reasons: details.reasons,
      };
    }

    return {
      ok: true,
      status: response.status,
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: "network_error",
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}
