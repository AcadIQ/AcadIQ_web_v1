import type {
  DataConfidenceSegment,
  DataConfidenceSegmentId,
  FrameworkReadinessItem,
  GoDataConfidenceSegmentDTO,
  GoFrameworkReadinessDTO,
  GoKeyObservationDTO,
  GoKpiMetricDTO,
  GoOverviewResponseDTO,
  InstitutionalOverviewPayload,
  KeyObservationItem,
  KpiMetric,
  ObservationSeverity,
  ReadinessStatus,
} from "@/types/institutional";

const OVERVIEW_ENDPOINT_PATH = "/api/v1/institutional/overview";

export class OverviewApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, options: { status: number; code: string }) {
    super(message);
    this.name = "OverviewApiError";
    this.status = options.status;
    this.code = options.code;
  }
}

export interface OverviewResult {
  data: InstitutionalOverviewPayload;
  statusCode: number;
}

export function getApiBaseUrl(): string | null {
  if (
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_USE_MOCK === "true"
  ) {
    return null;
  }
  const raw = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (!raw) {
    return null;
  }
  return raw.replace(/\/+$/, "");
}

export function buildAuthHeaders(
  accessToken?: string | null,
  includeJsonContentType = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  const trimmedToken = accessToken?.trim();
  if (trimmedToken) {
    headers.Authorization = `Bearer ${trimmedToken}`;
  }
  return headers;
}

export function deriveReadinessStatus(scorePct: number): ReadinessStatus {
  if (scorePct >= 80) {
    return "on_track";
  }
  if (scorePct >= 60) {
    return "watch";
  }
  return "at_risk";
}

function mapKpiDto(dto: GoKpiMetricDTO): KpiMetric {
  return {
    id: dto.id,
    label: dto.label,
    value: dto.value,
    unit: dto.unit,
    subtext: dto.subtext,
    trend: dto.trend,
    delta: dto.delta,
    deltaTone: dto.delta_tone,
    accent: dto.accent,
  };
}

function mapFrameworkReadinessDto(
  dto: GoFrameworkReadinessDTO,
): FrameworkReadinessItem {
  const mapped: FrameworkReadinessItem = {
    id: dto.id,
    name: dto.name,
    shortCode: dto.short_code,
    scorePct: dto.score_pct,
    status: deriveReadinessStatus(dto.score_pct),
    sharedElementsCount: dto.shared_elements_count,
    openGapsCount: dto.open_gaps_count,
    owningUnit: dto.owning_unit,
    lastSyncedAt: dto.last_synced_at,
  };

  if (typeof dto.target_elements === "number") {
    mapped.targetElements = dto.target_elements;
  }
  if (typeof dto.verified_count === "number") {
    mapped.verifiedCount = dto.verified_count;
  }
  if (typeof dto.pending_count === "number") {
    mapped.pendingCount = dto.pending_count;
  }

  return mapped;
}

function mapKeyObservationDto(dto: GoKeyObservationDTO): KeyObservationItem {
  const normalizedSeverity: ObservationSeverity =
    dto.severity === "info" ? "positive" : dto.severity;

  const mapped: KeyObservationItem = {
    id: dto.id,
    severity: normalizedSeverity,
    title: dto.title,
    description: dto.description,
    frameworkTags: dto.framework_tags,
    owningUnit: dto.owning_unit,
  };

  if (dto.severity === "info") {
    mapped.rawSeverity = "info";
  }
  if (dto.status !== undefined) {
    mapped.status = dto.status;
  }
  if (dto.created_at !== undefined) {
    mapped.createdAt = dto.created_at;
  }

  return mapped;
}

function mapDataConfidenceSegmentDto(
  dto: GoDataConfidenceSegmentDTO,
): DataConfidenceSegment {
  let normalizedId: DataConfidenceSegmentId;
  if (dto.id === "submitted") {
    normalizedId = "needs_review";
  } else if (dto.id === "draft") {
    normalizedId = "unverified";
  } else {
    normalizedId = dto.id;
  }

  const mapped: DataConfidenceSegment = {
    id: normalizedId,
    label: dto.label,
    percentage: dto.percentage,
    color: dto.color,
    elementCount: dto.element_count,
  };

  if (dto.id === "submitted" || dto.id === "draft") {
    mapped.rawId = dto.id;
  }

  return mapped;
}

export function mapGoOverviewDtoToViewModel(
  dto: GoOverviewResponseDTO,
): InstitutionalOverviewPayload {
  const mapped: InstitutionalOverviewPayload = {
    institutionName: dto.institution_name,
    briefLabel: dto.brief_label,
    dataLayerStatus: dto.data_layer_status,
    reportingCycle: dto.reporting_cycle,
    lastUpdated: dto.last_updated,
    kpis: dto.kpis.map(mapKpiDto),
    frameworkReadiness: dto.framework_readiness.map(mapFrameworkReadinessDto),
    keyObservations: dto.key_observations.map(mapKeyObservationDto),
    dataConfidenceMix: dto.data_confidence_mix.map(mapDataConfidenceSegmentDto),
  };

  if (typeof dto.is_empty_workspace === "boolean") {
    mapped.isEmptyWorkspace = dto.is_empty_workspace;
  }

  return mapped;
}

export const mapGoOverviewDtoToDomain = mapGoOverviewDtoToViewModel;

function isGoOverviewResponseDto(
  payload: unknown,
): payload is GoOverviewResponseDTO {
  if (typeof payload !== "object" || payload === null) {
    return false;
  }

  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.institution_name === "string" &&
    typeof candidate.brief_label === "string" &&
    typeof candidate.data_layer_status === "string" &&
    typeof candidate.reporting_cycle === "string" &&
    typeof candidate.last_updated === "string" &&
    Array.isArray(candidate.kpis) &&
    Array.isArray(candidate.framework_readiness) &&
    Array.isArray(candidate.key_observations) &&
    Array.isArray(candidate.data_confidence_mix)
  );
}

async function parseOverviewErrorDetails(
  response: Response,
): Promise<{ code: string; message: string }> {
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
    // Ignore non-JSON error responses.
  }

  return { code, message };
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

/**
 * Fetches Module 01 Institutional Overview from the Go backend API using
 * `cache: "no-store"` to prevent cross-tenant ISR/data-cache leakage.
 * Throws typed `OverviewApiError` on unauthenticated sessions, unconfigured
 * API base URL, HTTP errors, invalid responses, or network failures.
 */
export async function fetchInstitutionalOverview(
  accessToken?: string | null,
  options?: { signal?: AbortSignal },
): Promise<OverviewResult> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    throw new OverviewApiError(
      "Institutional overview API URL (NEXT_PUBLIC_API_BASE_URL) is not configured.",
      { status: 0, code: "api_unconfigured" },
    );
  }

  const trimmedToken = accessToken?.trim();
  if (!trimmedToken) {
    throw new OverviewApiError(
      "Authentication session is required to load institutional overview data.",
      { status: 401, code: "unauthorized" },
    );
  }

  const endpoint = `${baseUrl}${OVERVIEW_ENDPOINT_PATH}`;

  try {
    const response = await fetch(endpoint, {
      headers: buildAuthHeaders(trimmedToken),
      cache: "no-store",
      signal: options?.signal,
    });

    if (!response.ok) {
      const details = await parseOverviewErrorDetails(response);
      throw new OverviewApiError(details.message, {
        status: response.status,
        code: details.code,
      });
    }

    const raw: unknown = await response.json();
    if (!isGoOverviewResponseDto(raw)) {
      throw new OverviewApiError(
        "Unexpected response schema from institutional overview endpoint.",
        { status: response.status, code: "invalid_response" },
      );
    }

    return {
      data: mapGoOverviewDtoToViewModel(raw),
      statusCode: response.status,
    };
  } catch (err) {
    if (err instanceof OverviewApiError || isAbortError(err)) {
      throw err;
    }
    throw new OverviewApiError(
      err instanceof Error
        ? err.message
        : "Network error while loading institutional overview.",
      { status: 0, code: "network_error" },
    );
  }
}

export async function getInstitutionalOverview(
  accessToken?: string | null,
  options?: { signal?: AbortSignal },
): Promise<InstitutionalOverviewPayload> {
  const result = await fetchInstitutionalOverview(accessToken, options);
  return result.data;
}
