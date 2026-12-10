import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";
import type {
  DataConfidenceSegment,
  FrameworkReadinessItem,
  GoDataConfidenceSegmentDTO,
  GoFrameworkReadinessDTO,
  GoKeyObservationDTO,
  GoKpiMetricDTO,
  GoOverviewResponseDTO,
  InstitutionalOverviewPayload,
  KeyObservationItem,
  KpiMetric,
  ReadinessStatus,
} from "@/types/institutional";

const OVERVIEW_ENDPOINT_PATH = "/api/v1/institutional/overview";

export type OverviewApiStatus =
  | "live"
  | "mock_offline"
  | "unauthorized"
  | "forbidden"
  | "error";

export interface OverviewFetchResult {
  data: InstitutionalOverviewPayload;
  apiStatus: OverviewApiStatus;
  statusCode?: number;
  errorMessage?: string;
}

export function getApiBaseUrl(): string | null {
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
  return {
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
}

function mapKeyObservationDto(dto: GoKeyObservationDTO): KeyObservationItem {
  return {
    id: dto.id,
    severity: dto.severity,
    title: dto.title,
    description: dto.description,
    frameworkTags: dto.framework_tags,
    owningUnit: dto.owning_unit,
  };
}

function mapDataConfidenceSegmentDto(
  dto: GoDataConfidenceSegmentDTO,
): DataConfidenceSegment {
  return {
    id: dto.id,
    label: dto.label,
    percentage: dto.percentage,
    color: dto.color,
    elementCount: dto.element_count,
  };
}

export function mapGoOverviewDtoToDomain(
  dto: GoOverviewResponseDTO,
): InstitutionalOverviewPayload {
  return {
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
}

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

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === "string" && body.error.trim()) {
      return body.error;
    }
    if (typeof body.message === "string" && body.message.trim()) {
      return body.message;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }
  return response.statusText || `HTTP ${response.status}`;
}

/**
 * Fetches Module 01 Institutional Overview from the Go backend API using
 * `cache: "no-store"` to prevent cross-tenant ISR/data-cache leakage.
 * Falls back cleanly to OVERVIEW_MOCK_DATA when NEXT_PUBLIC_API_BASE_URL is
 * unset or the API is offline, while surfacing explicit auth/HTTP status.
 */
export async function fetchOverviewFromApi(
  accessToken?: string | null,
): Promise<OverviewFetchResult> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return {
      data: OVERVIEW_MOCK_DATA,
      apiStatus: "mock_offline",
    };
  }

  const endpoint = `${baseUrl}${OVERVIEW_ENDPOINT_PATH}`;

  try {
    const response = await fetch(endpoint, {
      headers: buildAuthHeaders(accessToken),
      cache: "no-store",
    });

    if (!response.ok) {
      const errorMessage = await extractErrorMessage(response);
      if (response.status === 401) {
        return {
          data: OVERVIEW_MOCK_DATA,
          apiStatus: "unauthorized",
          statusCode: 401,
          errorMessage,
        };
      }
      if (response.status === 403) {
        return {
          data: OVERVIEW_MOCK_DATA,
          apiStatus: "forbidden",
          statusCode: 403,
          errorMessage,
        };
      }
      return {
        data: OVERVIEW_MOCK_DATA,
        apiStatus: "error",
        statusCode: response.status,
        errorMessage,
      };
    }

    const raw: unknown = await response.json();
    if (!isGoOverviewResponseDto(raw)) {
      return {
        data: OVERVIEW_MOCK_DATA,
        apiStatus: "error",
        statusCode: response.status,
        errorMessage: "Unexpected response schema from overview endpoint.",
      };
    }

    return {
      data: mapGoOverviewDtoToDomain(raw),
      apiStatus: "live",
      statusCode: response.status,
    };
  } catch (err) {
    return {
      data: OVERVIEW_MOCK_DATA,
      apiStatus: "mock_offline",
      errorMessage: err instanceof Error ? err.message : "Network error",
    };
  }
}

export async function getInstitutionalOverview(
  accessToken?: string | null,
): Promise<InstitutionalOverviewPayload> {
  const result = await fetchOverviewFromApi(accessToken);
  return result.data;
}
