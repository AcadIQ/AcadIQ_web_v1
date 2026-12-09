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

export async function getInstitutionalOverview(): Promise<InstitutionalOverviewPayload> {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (!baseUrl) {
    return OVERVIEW_MOCK_DATA;
  }

  const endpoint = `${baseUrl.replace(/\/+$/, "")}${OVERVIEW_ENDPOINT_PATH}`;

  try {
    const response = await fetch(endpoint, {
      headers: {
        Accept: "application/json",
      },
      next: { revalidate: 60 },
    });

    if (!response.ok) {
      return OVERVIEW_MOCK_DATA;
    }

    const raw: unknown = await response.json();
    if (!isGoOverviewResponseDto(raw)) {
      return OVERVIEW_MOCK_DATA;
    }

    return mapGoOverviewDtoToDomain(raw);
  } catch {
    return OVERVIEW_MOCK_DATA;
  }
}
