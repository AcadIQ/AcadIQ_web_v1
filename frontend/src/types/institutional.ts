export type ReadinessStatus = "on_track" | "watch" | "at_risk";

export type KpiAccent = "primary" | "blue" | "gold";

export type DeltaTone = "positive" | "negative" | "neutral";

export type ObservationSeverity = "positive" | "warning" | "critical";

export type DataConfidenceSegmentId = "verified" | "needs_review" | "unverified";

export interface KpiMetric {
  id: string;
  label: string;
  value: string | number;
  unit?: string;
  subtext?: string;
  trend?: string;
  delta?: string;
  deltaTone?: DeltaTone;
  accent: KpiAccent;
}

export interface FrameworkReadinessItem {
  id: string;
  name: string;
  shortCode: string;
  scorePct: number;
  status: ReadinessStatus;
  sharedElementsCount: number;
  openGapsCount: number;
  owningUnit: string;
  lastSyncedAt: string;
}

export interface KeyObservationItem {
  id: string;
  severity: ObservationSeverity;
  title: string;
  description: string;
  frameworkTags?: string[];
  owningUnit?: string;
}

export interface DataConfidenceSegment {
  id: DataConfidenceSegmentId;
  label: string;
  percentage: number;
  color: string;
  elementCount?: number;
}

export interface InstitutionalOverviewPayload {
  institutionName: string;
  briefLabel: string;
  dataLayerStatus: string;
  reportingCycle: string;
  lastUpdated: string;
  kpis: KpiMetric[];
  frameworkReadiness: FrameworkReadinessItem[];
  keyObservations: KeyObservationItem[];
  dataConfidenceMix: DataConfidenceSegment[];
}

export interface GoKpiMetricDTO {
  id: string;
  label: string;
  value: string | number;
  unit?: string;
  subtext?: string;
  trend?: string;
  delta?: string;
  delta_tone?: DeltaTone;
  accent: KpiAccent;
}

export interface GoFrameworkReadinessDTO {
  id: string;
  name: string;
  short_code: string;
  score_pct: number;
  status?: ReadinessStatus;
  shared_elements_count: number;
  open_gaps_count: number;
  owning_unit: string;
  last_synced_at: string;
}

export interface GoKeyObservationDTO {
  id: string;
  severity: ObservationSeverity;
  title: string;
  description: string;
  framework_tags?: string[];
  owning_unit?: string;
}

export interface GoDataConfidenceSegmentDTO {
  id: DataConfidenceSegmentId;
  label: string;
  percentage: number;
  color: string;
  element_count?: number;
}

export interface GoOverviewResponseDTO {
  institution_name: string;
  brief_label: string;
  data_layer_status: string;
  reporting_cycle: string;
  last_updated: string;
  kpis: GoKpiMetricDTO[];
  framework_readiness: GoFrameworkReadinessDTO[];
  key_observations: GoKeyObservationDTO[];
  data_confidence_mix: GoDataConfidenceSegmentDTO[];
}
