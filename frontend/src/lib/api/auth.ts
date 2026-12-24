import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";
import {
  apiRequest,
  parseErrorDetails,
  readReferenceCode,
  type ApiResult,
} from "@/lib/api/request";

export type AppRole = "admin" | "owner" | "reviewer" | "viewer" | "guest" | string;

export interface AuthMeResponse {
  user_id: string;
  institution_name: string;
  full_name: string;
  username?: string | null;
  email: string;
  role: AppRole;
  is_admin: boolean;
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
  /** Value of the X-Request-Id response header. */
  referenceCode?: string;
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
        referenceCode: details.referenceCode,
        retryAfterSeconds: details.retryAfterSeconds,
        reasons: details.reasons,
      };
    }

    const data = (await response.json()) as LoginResponse;
    return {
      ok: true,
      status: response.status,
      data,
      referenceCode: readReferenceCode(response),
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
        referenceCode: details.referenceCode,
        retryAfterSeconds: details.retryAfterSeconds,
        reasons: details.reasons,
      };
    }

    const data = (await response.json()) as AuthMeResponse;
    return {
      ok: true,
      status: response.status,
      data,
      referenceCode: readReferenceCode(response),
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
        referenceCode: details.referenceCode,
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

/**
 * Asks for a reset link via POST /api/v1/auth/forgot-password. The reply is the
 * same whether or not the account exists.
 */
export function forgotPasswordWithApi(
  email: string,
  turnstileToken?: string | null,
): Promise<ApiResult<void>> {
  const token = turnstileToken?.trim();
  return apiRequest("/api/v1/auth/forgot-password", {
    method: "POST",
    body: { email, ...(token ? { turnstile_token: token } : {}) },
  });
}

/** Sets a new password from an emailed link via POST /api/v1/auth/reset-password. */
export function resetPasswordWithApi(
  token: string,
  newPassword: string,
): Promise<ApiResult<void>> {
  return apiRequest("/api/v1/auth/reset-password", {
    method: "POST",
    body: { token, new_password: newPassword },
  });
}
