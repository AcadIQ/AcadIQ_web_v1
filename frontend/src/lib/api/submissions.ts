import { buildAuthHeaders, getApiBaseUrl } from "@/lib/api/overview";

export const SUBMISSIONS_STORAGE_KEY = "acadiq_preview_submissions_v1";
const SUBMISSIONS_ENDPOINT_PATH = "/api/v1/submissions";

export type SubmissionStatus =
  | "pending_validation"
  | "verified"
  | "needs_review";

export interface InstitutionalSubmission {
  id: string;
  framework: string;
  elementCode: string;
  metricLabel: string;
  value: string;
  unit: string;
  reportingPeriod: string;
  evidenceNote: string;
  status: SubmissionStatus;
  submittedBy?: string;
  submittedAt: string;
}

export interface CreateSubmissionInput {
  framework: string;
  elementCode: string;
  metricLabel: string;
  value: string;
  unit: string;
  reportingPeriod: string;
  evidenceNote: string;
}

export type SubmissionsMode = "live" | "local-only" | "unauthorized" | "error";

export interface SubmissionsResult {
  items: InstitutionalSubmission[];
  mode: SubmissionsMode;
  errorMessage?: string;
}

export interface CreateSubmissionResult {
  ok: boolean;
  item?: InstitutionalSubmission;
  mode: SubmissionsMode;
  status?: number;
  errorMessage?: string;
}

const DEFAULT_PREVIEW_SUBMISSIONS: InstitutionalSubmission[] = [
  {
    id: "sub-preview-1",
    framework: "NAAC",
    elementCode: "NAAC-2.4.2",
    metricLabel: "Full-Time Faculty with PhD",
    value: "78.4",
    unit: "%",
    reportingPeriod: "AY 2025-26",
    evidenceNote: "HRMS verified faculty qualification register & doctoral certificates.",
    status: "verified",
    submittedBy: "HR & Academic Cell",
    submittedAt: "2026-04-08T08:30:00Z",
  },
  {
    id: "sub-preview-2",
    framework: "ESG",
    elementCode: "ESG-7.1.2",
    metricLabel: "On-Site Renewable Solar Generation",
    value: "1,420",
    unit: "MWh",
    reportingPeriod: "AY 2025-26",
    evidenceNote: "Campus smart meter telemetry pending quarterly utility bill PDF.",
    status: "needs_review",
    submittedBy: "Sustainability Cell",
    submittedAt: "2026-04-07T15:10:00Z",
  },
];

function normalizeStatus(raw: unknown): SubmissionStatus {
  if (raw === "verified" || raw === "needs_review" || raw === "pending_validation") {
    return raw;
  }
  if (raw === "flagged") {
    return "needs_review";
  }
  return "pending_validation";
}

function mapSubmissionDto(raw: unknown): InstitutionalSubmission | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id : `sub-${Date.now()}`;
  const framework =
    typeof obj.framework_code === "string"
      ? obj.framework_code
      : typeof obj.framework === "string"
        ? obj.framework
        : "NAAC";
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
  const rawValue = obj.metric_value ?? obj.value;
  const value =
    typeof rawValue === "string" || typeof rawValue === "number"
      ? String(rawValue)
      : "";
  const unit = typeof obj.unit === "string" ? obj.unit : "";
  const reportingPeriod =
    typeof obj.reporting_period === "string"
      ? obj.reporting_period
      : typeof obj.reportingPeriod === "string"
        ? obj.reportingPeriod
        : "";
  const evidenceNote =
    typeof obj.evidence_note === "string"
      ? obj.evidence_note
      : typeof obj.evidenceNote === "string"
        ? obj.evidenceNote
        : "";
  const submittedBy =
    typeof obj.submitted_by_name === "string"
      ? obj.submitted_by_name
      : typeof obj.submitted_by === "string"
        ? obj.submitted_by
        : typeof obj.submittedBy === "string"
          ? obj.submittedBy
          : undefined;
  const submittedAt =
    typeof obj.submitted_at === "string"
      ? obj.submitted_at
      : typeof obj.submittedAt === "string"
        ? obj.submittedAt
        : typeof obj.created_at === "string"
          ? obj.created_at
          : new Date().toISOString();

  if (!elementCode && !metricLabel) {
    return null;
  }

  return {
    id,
    framework,
    elementCode,
    metricLabel,
    value,
    unit,
    reportingPeriod,
    evidenceNote,
    status: normalizeStatus(obj.status),
    submittedBy,
    submittedAt,
  };
}

function readLocalPreviewSubmissions(): InstitutionalSubmission[] {
  if (typeof window === "undefined") {
    return DEFAULT_PREVIEW_SUBMISSIONS;
  }

  try {
    const raw = window.localStorage.getItem(SUBMISSIONS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_PREVIEW_SUBMISSIONS;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return DEFAULT_PREVIEW_SUBMISSIONS;
    }
    const mapped = parsed
      .map(mapSubmissionDto)
      .filter((item): item is InstitutionalSubmission => item !== null);
    return mapped.length > 0 ? mapped : DEFAULT_PREVIEW_SUBMISSIONS;
  } catch {
    return DEFAULT_PREVIEW_SUBMISSIONS;
  }
}

function writeLocalPreviewSubmissions(items: InstitutionalSubmission[]): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SUBMISSIONS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors in preview mode.
  }
}

async function parseSubmissionError(response: Response): Promise<string> {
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
    // Ignore malformed JSON error payloads.
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * Fetches institutional data submissions from GET /api/v1/submissions with
 * Bearer JWT & `cache: "no-store"`, falling back cleanly to local preview
 * records when the Go API or session is unavailable.
 */
export async function getSubmissions(
  accessToken?: string | null,
): Promise<SubmissionsResult> {
  const baseUrl = getApiBaseUrl();
  const token = accessToken?.trim();

  if (!baseUrl || !token) {
    return {
      items: readLocalPreviewSubmissions(),
      mode: "local-only",
    };
  }

  try {
    const response = await fetch(`${baseUrl}${SUBMISSIONS_ENDPOINT_PATH}`, {
      method: "GET",
      headers: buildAuthHeaders(token),
      cache: "no-store",
    });

    if (!response.ok) {
      const errorMessage = await parseSubmissionError(response);
      return {
        items: readLocalPreviewSubmissions(),
        mode: response.status === 401 ? "unauthorized" : "error",
        errorMessage,
      };
    }

    const raw = (await response.json()) as unknown;
    const rawList = Array.isArray(raw)
      ? raw
      : typeof raw === "object" &&
          raw !== null &&
          Array.isArray((raw as { items?: unknown }).items)
        ? (raw as { items: unknown[] }).items
        : [];

    const items = rawList
      .map(mapSubmissionDto)
      .filter((item): item is InstitutionalSubmission => item !== null);

    return {
      items,
      mode: "live",
    };
  } catch (err) {
    return {
      items: readLocalPreviewSubmissions(),
      mode: "local-only",
      errorMessage: err instanceof Error ? err.message : "Network error",
    };
  }
}

/**
 * Submits a new institutional data element via POST /api/v1/submissions with
 * Bearer JWT & `cache: "no-store"`, falling back cleanly to local-only preview
 * storage when NEXT_PUBLIC_API_BASE_URL or an authenticated session is absent.
 */
export async function createSubmission(
  input: CreateSubmissionInput,
  accessToken?: string | null,
): Promise<CreateSubmissionResult> {
  const baseUrl = getApiBaseUrl();
  const token = accessToken?.trim();

  const localRecord: InstitutionalSubmission = {
    id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    framework: input.framework.trim(),
    elementCode: input.elementCode.trim(),
    metricLabel: input.metricLabel.trim(),
    value: input.value.trim(),
    unit: input.unit.trim(),
    reportingPeriod: input.reportingPeriod.trim(),
    evidenceNote: input.evidenceNote.trim(),
    status: "pending_validation",
    submittedBy: "Local Preview Contributor",
    submittedAt: new Date().toISOString(),
  };

  if (!baseUrl || !token) {
    const existing = readLocalPreviewSubmissions();
    const updated = [localRecord, ...existing];
    writeLocalPreviewSubmissions(updated);
    return {
      ok: true,
      item: localRecord,
      mode: "local-only",
    };
  }

  try {
    const response = await fetch(`${baseUrl}${SUBMISSIONS_ENDPOINT_PATH}`, {
      method: "POST",
      headers: buildAuthHeaders(token, true),
      cache: "no-store",
      body: JSON.stringify({
        framework_code: input.framework.trim(),
        element_code: input.elementCode.trim(),
        metric_label: input.metricLabel.trim(),
        metric_value: input.value.trim(),
        unit: input.unit.trim(),
        reporting_period: input.reportingPeriod.trim(),
        evidence_note: input.evidenceNote.trim(),
      }),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        mode: response.status === 401 ? "unauthorized" : "error",
        errorMessage: await parseSubmissionError(response),
      };
    }

    const raw = (await response.json()) as unknown;
    const candidate =
      typeof raw === "object" &&
      raw !== null &&
      "item" in (raw as Record<string, unknown>)
        ? (raw as { item: unknown }).item
        : raw;

    const mapped = mapSubmissionDto(candidate) ?? localRecord;
    return {
      ok: true,
      item: mapped,
      status: response.status,
      mode: "live",
    };
  } catch (err) {
    return {
      ok: false,
      mode: "error",
      errorMessage: err instanceof Error ? err.message : "Network error",
    };
  }
}
