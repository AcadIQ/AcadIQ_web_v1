import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";
import { readReferenceCode } from "@/lib/api/request";
import type { SubmissionRecord, SubmissionStatus } from "@/types/institutional";

export type { SubmissionRecord, SubmissionStatus };

const SUBMISSIONS_ENDPOINT_PATH = "/api/v1/submissions";

export class SubmissionsApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Support code from the X-Request-Id response header. */
  readonly referenceCode?: string;

  constructor(
    message: string,
    options: { status: number; code: string; referenceCode?: string },
  ) {
    super(message);
    this.name = "SubmissionsApiError";
    this.status = options.status;
    this.code = options.code;
    this.referenceCode = options.referenceCode;
  }
}

export interface ListSubmissionsFilter {
  framework?: string;
  status?: string;
  q?: string;
  limit?: number;
  cursor?: string;
}

export interface ListSubmissionsResponse {
  submissions: SubmissionRecord[];
  total: number;
  next_cursor?: string;
}

export interface CreateSubmissionInput {
  framework_code?: string;
  framework?: string;
  element_code?: string;
  elementCode?: string;
  metric_label?: string;
  metricLabel?: string;
  metric_value?: string;
  value?: string;
  unit?: string;
  reporting_period?: string;
  reportingPeriod?: string;
  evidence_note?: string;
  evidenceNote?: string;
  status?: "draft" | "submitted";
}

export interface UpdateSubmissionStatusInput {
  status: "verified" | "needs_review" | "rejected" | "submitted";
  review_note?: string;
  /** Required to verify: the record's version, from `getSubmissionVersion`. */
  seen_at?: string;
}

/**
 * The timestamp that names the version on screen, exactly as received. Never
 * pass it through Date: that drops microseconds and the server would refuse it.
 */
export function getSubmissionVersion(record: SubmissionRecord): string {
  return record.updated_at || record.created_at;
}

function normalizeStatus(raw: unknown): SubmissionStatus {
  if (
    raw === "draft" ||
    raw === "submitted" ||
    raw === "verified" ||
    raw === "needs_review" ||
    raw === "rejected"
  ) {
    return raw;
  }
  if (raw === "flagged") {
    return "needs_review";
  }
  return "submitted";
}

function mapSubmissionRecord(raw: unknown): SubmissionRecord | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const obj = raw as Record<string, unknown>;

  const id = typeof obj.id === "string" ? obj.id : "";
  const elementCode =
    typeof obj.element_code === "string"
      ? obj.element_code
      : typeof obj.elementCode === "string"
        ? obj.elementCode
        : "";
  const metricLabel =
    typeof obj.metric_label === "string"
      ? obj.metric_label
      : typeof obj.metricLabel === "string"
        ? obj.metricLabel
        : "";

  if (!id && !elementCode && !metricLabel) {
    return null;
  }

  const rawValue = obj.metric_value ?? obj.value;
  const metricValue =
    typeof rawValue === "string" || typeof rawValue === "number"
      ? String(rawValue)
      : "";

  const record: SubmissionRecord = {
    id,
    submitted_by: typeof obj.submitted_by === "string" ? obj.submitted_by : "",
    submitted_by_name:
      typeof obj.submitted_by_name === "string"
        ? obj.submitted_by_name
        : typeof obj.submittedBy === "string"
          ? obj.submittedBy
          : "",
    framework_code:
      typeof obj.framework_code === "string"
        ? obj.framework_code
        : typeof obj.framework === "string"
          ? obj.framework
          : "",
    element_code: elementCode,
    metric_label: metricLabel,
    metric_value: metricValue,
    unit: typeof obj.unit === "string" ? obj.unit : "",
    reporting_period:
      typeof obj.reporting_period === "string"
        ? obj.reporting_period
        : typeof obj.reportingPeriod === "string"
          ? obj.reportingPeriod
          : "",
    evidence_note:
      typeof obj.evidence_note === "string"
        ? obj.evidence_note
        : typeof obj.evidenceNote === "string"
          ? obj.evidenceNote
          : "",
    status: normalizeStatus(obj.status),
    created_at:
      typeof obj.created_at === "string"
        ? obj.created_at
        : typeof obj.submittedAt === "string"
          ? obj.submittedAt
          : "",
  };

  if (obj.submitted_by_username !== undefined) {
    record.submitted_by_username =
      typeof obj.submitted_by_username === "string"
        ? obj.submitted_by_username
        : null;
  }
  if (obj.verified_by !== undefined) {
    record.verified_by =
      typeof obj.verified_by === "string" ? obj.verified_by : null;
  }
  if (obj.verified_by_name !== undefined) {
    record.verified_by_name =
      typeof obj.verified_by_name === "string" ? obj.verified_by_name : null;
  }
  if (typeof obj.review_note === "string") {
    record.review_note = obj.review_note;
  }
  if (obj.verified_at !== undefined) {
    record.verified_at =
      typeof obj.verified_at === "string" ? obj.verified_at : null;
  }
  if (obj.updated_at !== undefined) {
    record.updated_at =
      typeof obj.updated_at === "string" ? obj.updated_at : null;
  }

  return record;
}

async function parseSubmissionError(
  response: Response,
): Promise<{ code: string; message: string; referenceCode?: string }> {
  let code = `http_${response.status}`;
  let message = response.statusText || `HTTP ${response.status}`;

  try {
    const body = (await response.json()) as {
      error?: unknown;
      message?: unknown;
    };
    if (typeof body.error === "string" && body.error.trim()) {
      code = body.error.trim();
    }
    if (typeof body.message === "string" && body.message.trim()) {
      message = body.message.trim();
    } else if (typeof body.error === "string" && body.error.trim()) {
      message = body.error.trim();
    }
  } catch {
    // Ignore malformed JSON error payloads.
  }

  return { code, message, referenceCode: readReferenceCode(response) };
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

function requireApiConfigAndToken(accessToken?: string | null): {
  baseUrl: string;
  token: string;
} {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new SubmissionsApiError(
      "Submissions API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
      { status: 0, code: "api_unconfigured" },
    );
  }
  const token = accessToken?.trim();
  if (!token) {
    throw new SubmissionsApiError(
      "Authentication session is required to access institutional submissions.",
      { status: 401, code: "unauthorized" },
    );
  }
  return { baseUrl, token };
}

/**
 * Lists institutional data submissions from GET /api/v1/submissions with
 * Bearer JWT, `cache: "no-store"`, and optional filter/pagination query params.
 * Throws typed `SubmissionsApiError` on failure.
 */
export async function listSubmissions(
  filter?: ListSubmissionsFilter,
  accessToken?: string | null,
  options?: { signal?: AbortSignal },
): Promise<ListSubmissionsResponse> {
  const { baseUrl, token } = requireApiConfigAndToken(accessToken);

  const params = new URLSearchParams();
  if (filter?.framework?.trim()) {
    params.set("framework", filter.framework.trim());
  }
  if (filter?.status?.trim()) {
    params.set("status", filter.status.trim());
  }
  if (filter?.q?.trim()) {
    params.set("q", filter.q.trim());
  }
  if (typeof filter?.limit === "number" && Number.isFinite(filter.limit)) {
    params.set("limit", String(Math.trunc(filter.limit)));
  }
  if (filter?.cursor?.trim()) {
    params.set("cursor", filter.cursor.trim());
  }

  const query = params.toString();
  const url = `${baseUrl}${SUBMISSIONS_ENDPOINT_PATH}${query ? `?${query}` : ""}`;

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: buildAuthHeaders(token),
      cache: "no-store",
      signal: options?.signal,
    });

    if (!response.ok) {
      const details = await parseSubmissionError(response);
      throw new SubmissionsApiError(details.message, {
        status: response.status,
        code: details.code,
        referenceCode: details.referenceCode,
      });
    }

    const raw = (await response.json()) as unknown;
    const obj =
      typeof raw === "object" && raw !== null
        ? (raw as Record<string, unknown>)
        : {};

    const rawList = Array.isArray(raw)
      ? raw
      : Array.isArray(obj.submissions)
        ? obj.submissions
        : Array.isArray(obj.items)
          ? obj.items
          : null;

    if (rawList === null) {
      throw new SubmissionsApiError(
        "Unexpected response schema from submissions endpoint.",
        { status: response.status, code: "invalid_response" },
      );
    }

    const submissions = rawList
      .map(mapSubmissionRecord)
      .filter((item): item is SubmissionRecord => item !== null);

    const total =
      typeof obj.total === "number" && Number.isFinite(obj.total)
        ? obj.total
        : submissions.length;

    const result: ListSubmissionsResponse = {
      submissions,
      total,
    };
    if (typeof obj.next_cursor === "string" && obj.next_cursor.trim()) {
      result.next_cursor = obj.next_cursor;
    }

    return result;
  } catch (err) {
    if (err instanceof SubmissionsApiError || isAbortError(err)) {
      throw err;
    }
    throw new SubmissionsApiError(
      err instanceof Error
        ? err.message
        : "Network error while loading submissions.",
      { status: 0, code: "network_error" },
    );
  }
}

/**
 * Persists a new institutional data element via POST /api/v1/submissions with
 * Bearer JWT and `cache: "no-store"`. Supports `"draft"` and `"submitted"`.
 */
export async function createSubmission(
  input: CreateSubmissionInput,
  accessToken?: string | null,
  options?: { signal?: AbortSignal },
): Promise<SubmissionRecord> {
  const { baseUrl, token } = requireApiConfigAndToken(accessToken);

  const payload: Record<string, string> = {
    framework_code: (input.framework_code ?? input.framework ?? "").trim(),
    element_code: (input.element_code ?? input.elementCode ?? "").trim(),
    metric_label: (input.metric_label ?? input.metricLabel ?? "").trim(),
    metric_value: (input.metric_value ?? input.value ?? "").trim(),
    unit: (input.unit ?? "").trim(),
    reporting_period: (
      input.reporting_period ??
      input.reportingPeriod ??
      ""
    ).trim(),
    evidence_note: (input.evidence_note ?? input.evidenceNote ?? "").trim(),
  };

  if (input.status) {
    payload.status = input.status;
  }

  try {
    const response = await fetch(`${baseUrl}${SUBMISSIONS_ENDPOINT_PATH}`, {
      method: "POST",
      headers: buildAuthHeaders(token, true),
      cache: "no-store",
      signal: options?.signal,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const details = await parseSubmissionError(response);
      throw new SubmissionsApiError(details.message, {
        status: response.status,
        code: details.code,
        referenceCode: details.referenceCode,
      });
    }

    const raw = (await response.json()) as unknown;
    const candidate =
      typeof raw === "object" &&
      raw !== null &&
      "item" in (raw as Record<string, unknown>)
        ? (raw as { item: unknown }).item
        : raw;

    const mapped = mapSubmissionRecord(candidate);
    if (!mapped) {
      throw new SubmissionsApiError(
        "Unexpected response schema after creating submission.",
        { status: response.status, code: "invalid_response" },
      );
    }

    return mapped;
  } catch (err) {
    if (err instanceof SubmissionsApiError || isAbortError(err)) {
      throw err;
    }
    throw new SubmissionsApiError(
      err instanceof Error
        ? err.message
        : "Network error while creating submission.",
      { status: 0, code: "network_error" },
    );
  }
}

/**
 * Transitions a submission's verification status via
 * PATCH /api/v1/submissions/{id}/status (`verified`, `needs_review`,
 * `rejected`, or `submitted`).
 */
export async function updateSubmissionStatus(
  id: string,
  input: UpdateSubmissionStatusInput,
  accessToken?: string | null,
  options?: { signal?: AbortSignal },
): Promise<SubmissionRecord> {
  const { baseUrl, token } = requireApiConfigAndToken(accessToken);
  const trimmedId = id.trim();
  if (!trimmedId) {
    throw new SubmissionsApiError("Submission ID is required.", {
      status: 400,
      code: "bad_request",
    });
  }

  const body: {
    status: UpdateSubmissionStatusInput["status"];
    review_note?: string;
    seen_at?: string;
  } = {
    status: input.status,
  };
  if (input.review_note !== undefined) {
    body.review_note = input.review_note.trim();
  }
  if (input.seen_at !== undefined) {
    body.seen_at = input.seen_at;
  }

  try {
    const response = await fetch(
      `${baseUrl}${SUBMISSIONS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}/status`,
      {
        method: "PATCH",
        headers: buildAuthHeaders(token, true),
        cache: "no-store",
        signal: options?.signal,
        body: JSON.stringify(body),
      },
    );

    if (!response.ok) {
      const details = await parseSubmissionError(response);
      throw new SubmissionsApiError(details.message, {
        status: response.status,
        code: details.code,
        referenceCode: details.referenceCode,
      });
    }

    const raw = (await response.json()) as unknown;
    const mapped = mapSubmissionRecord(raw);
    if (!mapped) {
      throw new SubmissionsApiError(
        "Unexpected response schema after updating submission status.",
        { status: response.status, code: "invalid_response" },
      );
    }

    return mapped;
  } catch (err) {
    if (err instanceof SubmissionsApiError || isAbortError(err)) {
      throw err;
    }
    throw new SubmissionsApiError(
      err instanceof Error
        ? err.message
        : "Network error while updating submission status.",
      { status: 0, code: "network_error" },
    );
  }
}
