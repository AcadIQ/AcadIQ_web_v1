export type ReadinessStatus = "on_track" | "watch" | "at_risk";

export type KpiAccent = "primary" | "blue" | "gold";

export type DeltaTone = "positive" | "negative" | "neutral";

export type ObservationSeverity = "positive" | "warning" | "critical";

export type OverviewObservationSeverity = ObservationSeverity | "info";

export type ObservationStatus = "open" | "acknowledged" | "resolved";

export type DataConfidenceSegmentId = "verified" | "needs_review" | "unverified";

export type OverviewConfidenceSegmentId =
  | DataConfidenceSegmentId
  | "submitted"
  | "draft";

export type SubmissionStatus =
  | "draft"
  | "submitted"
  | "verified"
  | "needs_review"
  | "rejected";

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
  targetElements?: number;
  verifiedCount?: number;
  pendingCount?: number;
}

export interface KeyObservationItem {
  id: string;
  severity: ObservationSeverity;
  rawSeverity?: OverviewObservationSeverity;
  title: string;
  description: string;
  frameworkTags?: string[];
  owningUnit?: string;
  status?: ObservationStatus;
  createdAt?: string;
}

export interface DataConfidenceSegment {
  id: DataConfidenceSegmentId;
  rawId?: OverviewConfidenceSegmentId;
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
  isEmptyWorkspace?: boolean;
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
  target_elements?: number;
  verified_count?: number;
  pending_count?: number;
}

export interface GoKeyObservationDTO {
  id: string;
  severity: OverviewObservationSeverity;
  title: string;
  description: string;
  framework_tags?: string[];
  owning_unit?: string;
  status?: ObservationStatus;
  created_at?: string;
}

export interface GoDataConfidenceSegmentDTO {
  id: OverviewConfidenceSegmentId;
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
  is_empty_workspace?: boolean;
}

export interface SubmissionRecord {
  id: string;
  submitted_by: string;
  submitted_by_name: string;
  submitted_by_username?: string | null;
  verified_by?: string | null;
  verified_by_name?: string | null;
  framework_code: string;
  element_code: string;
  metric_label: string;
  metric_value: string;
  unit: string;
  reporting_period: string;
  evidence_note: string;
  review_note?: string;
  status: SubmissionStatus;
  verified_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}
