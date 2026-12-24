import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
  errorCode?: string;
  referenceCode?: string;
  retryAfterSeconds?: number;
  reasons?: string[];
}

export const NETWORK_ERROR_MESSAGE =
  "Could not reach the server. Check your connection and try again.";

export interface ParsedErrorDetails {
  error: string;
  errorCode?: string;
  referenceCode?: string;
  retryAfterSeconds?: number;
  reasons?: string[];
}

/** Reads the short support code the API puts on every response. */
export function readReferenceCode(response: Response): string | undefined {
  return response.headers?.get("X-Request-Id")?.trim() || undefined;
}

/** Parses the `{error, message}` envelope defined in the API contract. */
export async function parseErrorDetails(
  response: Response,
): Promise<ParsedErrorDetails> {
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
    const retryAfterHeader = response.headers?.get("Retry-After");
    if (retryAfterHeader) {
      const parsedHeader = Number(retryAfterHeader);
      if (Number.isFinite(parsedHeader) && parsedHeader >= 0) {
        retryAfterSeconds = Math.ceil(parsedHeader);
      }
    }
  }

  return {
    error:
      message ??
      errorCode ??
      (response.statusText || `HTTP ${response.status}`),
    errorCode,
    referenceCode: readReferenceCode(response),
    retryAfterSeconds,
    reasons,
  };
}

/**
 * The code to show next to an error. Only access-denied and unexpected
 * failures carry one: other messages already say what to do.
 */
export function getDisplayReference(result: {
  status?: number;
  errorCode?: string;
  referenceCode?: string;
}): string | undefined {
  const status = result.status ?? 0;
  const needsReference =
    status === 403 || status >= 500 || result.errorCode === "invalid_response";
  return needsReference ? result.referenceCode : undefined;
}

/** An error ready to show: the message plus a support code when one helps. */
export interface RequestFailure {
  message: string;
  referenceCode?: string;
}

export function toRequestFailure(
  result: {
    status?: number;
    error?: string;
    errorCode?: string;
    referenceCode?: string;
  },
  fallback: string,
): RequestFailure {
  return {
    message: result.error || fallback,
    referenceCode: getDisplayReference(result),
  };
}

export interface ApiRequestOptions<T> {
  method?: "GET" | "POST" | "PUT" | "PATCH";
  body?: unknown;
  /** Omit for public endpoints. Pass null when the session is gone. */
  accessToken?: string | null;
  /** Maps the JSON body. Must throw when the shape is wrong. Omit for 202/204 replies. */
  parse?: (raw: unknown) => T;
}

export function sessionEndedResult<T>(): ApiResult<T> {
  return {
    ok: false,
    status: 401,
    errorCode: "unauthorized",
    error: "Your session has ended. Please sign in again.",
  };
}

/** Calls the Go API and always resolves to an `ApiResult`. */
export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions<T> = {},
): Promise<ApiResult<T>> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      ok: false,
      status: 0,
      errorCode: "api_unconfigured",
      error: "Go API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
    };
  }
  if ("accessToken" in options && !options.accessToken) {
    return sessionEndedResult();
  }

  const hasBody = options.body !== undefined;
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? "GET",
      headers: buildAuthHeaders(options.accessToken, hasBody),
      cache: "no-store",
      ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      errorCode: "network_error",
      error: NETWORK_ERROR_MESSAGE,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      ...(await parseErrorDetails(response)),
    };
  }

  const referenceCode = readReferenceCode(response);
  if (!options.parse) {
    return { ok: true, status: response.status, referenceCode };
  }
  try {
    return {
      ok: true,
      status: response.status,
      data: options.parse(await response.json()),
      referenceCode,
    };
  } catch {
    return {
      ok: false,
      status: response.status,
      errorCode: "invalid_response",
      error: "The server sent a reply we could not read. Please try again.",
      referenceCode,
    };
  }
}
