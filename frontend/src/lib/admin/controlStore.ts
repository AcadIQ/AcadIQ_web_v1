"use client";

import { useCallback, useSyncExternalStore } from "react";
import { DOMAIN_OWNERS, VALIDATION_LEVELS } from "@/data/controlDefaults";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";
import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";
import {
  ACCREDITATION_GAP_ALERTS,
  ACCREDITATION_KPIS,
  NAAC_CRITERIA_ITEMS,
  UPCOMING_SUBMISSIONS,
  type AccreditationGapAlert,
  type NaacCriterionItem,
  type UpcomingSubmissionItem,
} from "@/data/accreditationMock";
import {
  COMPOSITE_CONTRIBUTION,
  NIRF_PILLARS,
  RANKING_INSIGHTS,
  RANKING_KPIS,
  type CompositeContributionSegment,
  type NirfPillarItem,
  type RankingInsightItem,
} from "@/data/rankingMock";
import {
  ESG_KPIS,
  ESG_PILLARS,
  SDG_COVERAGE_ROWS,
  SUSTAINABILITY_NOTES,
  type EsgPillarItem,
  type SdgCoverageRow,
  type SustainabilityNoteItem,
} from "@/data/esgMock";
import {
  buildAuthHeaders,
  deriveReadinessStatus,
  getApiBaseUrl,
} from "@/lib/api/overview";
import { getSupabaseAccessToken } from "@/lib/supabase/client";
import { clearSessionIdentity } from "@/lib/session/sessionIdentity";
import type {
  DataConfidenceSegment,
  FrameworkReadinessItem,
  InstitutionalOverviewPayload,
  KeyObservationItem,
  KpiMetric,
  ReadinessStatus,
} from "@/types/institutional";

export const DEFAULT_INSTITUTION_NAME = "AcadIQ University";
export const CONTROL_STORAGE_KEY = "acadiq_control_state_v1";
const CONTROL_EVENT_NAME = "acadiq-control-state-changed";
const CONTROL_STATE_ENDPOINT_PATH = "/api/v1/admin/control-state";
const API_PUT_DEBOUNCE_MS = 450;

export type ModuleRolloutStatus = "live" | "queued" | "maintenance";
export type ValidationGateMode = "blocking" | "advisory";
export type ConnectorStatus = "connected" | "syncing" | "attention";
export type ControlSyncStatus = "synced" | "saving" | "local-only" | "error";

export type ManagedUserRole = "admin" | "owner" | "reviewer" | "viewer" | "guest";
export type ManagedUserStatus = "active" | "invited" | "suspended";

export interface ManagedUserRecord {
  id: string;
  fullName: string;
  email: string;
  role: ManagedUserRole;
  department: string;
  status: ManagedUserStatus;
  allowedModuleIds: number[];
  lastActiveAt: string | null;
}

export interface RoleAccessPolicy {
  role: ManagedUserRole;
  allowedModuleIds: number[];
  canEdit: boolean;
  canApprove: boolean;
}

export type AccreditationKpiItem = KpiMetric;
export type RankingKpiItem = KpiMetric;
export type EsgKpiItem = KpiMetric;

export type {
  AccreditationGapAlert,
  NaacCriterionItem,
  UpcomingSubmissionItem,
  CompositeContributionSegment,
  NirfPillarItem,
  RankingInsightItem,
  EsgPillarItem,
  SdgCoverageRow,
  SustainabilityNoteItem,
};

export interface AccreditationControlSlice {
  autoDeriveKpis: boolean;
  kpis: AccreditationKpiItem[];
  criteria: NaacCriterionItem[];
  gapAlerts: AccreditationGapAlert[];
  upcomingSubmissions: UpcomingSubmissionItem[];
}

export interface RankingControlSlice {
  autoDeriveKpis: boolean;
  kpis: RankingKpiItem[];
  pillars: NirfPillarItem[];
  insights: RankingInsightItem[];
  compositeContribution: CompositeContributionSegment[];
}

export interface EsgControlSlice {
  autoDeriveKpis: boolean;
  kpis: EsgKpiItem[];
  pillars: EsgPillarItem[];
  notes: SustainabilityNoteItem[];
  sdgCoverage: SdgCoverageRow[];
}

export interface ModuleControlRecord {
  id: number;
  code: string;
  slug: string;
  title: string;
  href: string;
  status: ModuleRolloutStatus;
  owner: string;
  notes: string;
}

export interface ValidationGateControl {
  level: number;
  name: string;
  costOrder: string;
  rule: string;
  example: string;
  enabled: boolean;
  mode: ValidationGateMode;
  passRatePct: number;
}

export interface DataConnectorControl {
  id: string;
  name: string;
  channel: string;
  sourceSystem: string;
  status: ConnectorStatus;
  autoSync: boolean;
  lastSyncedAt: string;
  recordsSynced: number;
}

export interface DomainOwnerControl {
  id: string;
  domain: string;
  owner: string;
  channel: string;
  verified: boolean;
}

export interface AdminAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  target: string;
}

export interface AcadIQControlState {
  version: 1;
  autoDeriveKpis: boolean;
  overview: InstitutionalOverviewPayload;
  modules: ModuleControlRecord[];
  validationGates: ValidationGateControl[];
  connectors: DataConnectorControl[];
  domainOwners: DomainOwnerControl[];
  auditLog: AdminAuditEntry[];
  managedUsers: ManagedUserRecord[];
  activePreviewUserId: string | null;
  accessPolicies: Record<ManagedUserRole, RoleAccessPolicy>;
  accreditation: AccreditationControlSlice;
  ranking: RankingControlSlice;
  esg: EsgControlSlice;
}

export interface ControlStoreSnapshot {
  state: AcadIQControlState;
  hasPersistedOverrides: boolean;
  syncStatus: ControlSyncStatus;
  syncError: string | null;
  isHydrating: boolean;
  lastSyncedAt: string | null;
}

const DEFAULT_CONNECTORS: DataConnectorControl[] = [
  {
    id: "conn-sis-erp",
    name: "Student Information System",
    channel: "Channel 1 · Direct DB",
    sourceSystem: "SIS / ERP",
    status: "connected",
    autoSync: true,
    lastSyncedAt: "2026-04-08T09:10:00Z",
    recordsSynced: 14820,
  },
  {
    id: "conn-hrms",
    name: "Human Resources & Cadre",
    channel: "Channel 2 · REST API",
    sourceSystem: "HRMS + Appointment PDFs",
    status: "connected",
    autoSync: true,
    lastSyncedAt: "2026-04-08T09:05:00Z",
    recordsSynced: 1284,
  },
  {
    id: "conn-lms",
    name: "Learning & Examination",
    channel: "Channel 2 · REST API",
    sourceSystem: "LMS & Exam Controller",
    status: "connected",
    autoSync: true,
    lastSyncedAt: "2026-04-08T08:50:00Z",
    recordsSynced: 38410,
  },
  {
    id: "conn-finance",
    name: "Audited Finance Ledgers",
    channel: "Channel 3 · Structured CSV",
    sourceSystem: "Finance ERP",
    status: "connected",
    autoSync: false,
    lastSyncedAt: "2026-04-07T17:30:00Z",
    recordsSynced: 960,
  },
  {
    id: "conn-research",
    name: "Bibliographic & Grants",
    channel: "Channel 7 · External Feed",
    sourceSystem: "Scopus / WoS / Grants",
    status: "connected",
    autoSync: true,
    lastSyncedAt: "2026-04-08T08:45:00Z",
    recordsSynced: 3420,
  },
  {
    id: "conn-sensors",
    name: "Campus Energy & Water",
    channel: "Channel 6 · IoT Telemetry",
    sourceSystem: "Smart Meters & BMS",
    status: "attention",
    autoSync: false,
    lastSyncedAt: "2026-04-06T14:20:00Z",
    recordsSynced: 612,
  },
  {
    id: "conn-ocr-vault",
    name: "Evidence Document Vault",
    channel: "Channel 4 · LayoutLM OCR",
    sourceSystem: "Signed PDFs & MoUs",
    status: "connected",
    autoSync: true,
    lastSyncedAt: "2026-04-08T09:15:00Z",
    recordsSynced: 203,
  },
];

const ALL_MODULE_IDS: number[] = PLATFORMS_MODULES.map((m) => m.id);

const DEFAULT_ACCESS_POLICIES: Record<ManagedUserRole, RoleAccessPolicy> = {
  admin: {
    role: "admin",
    allowedModuleIds: [...ALL_MODULE_IDS],
    canEdit: true,
    canApprove: true,
  },
  owner: {
    role: "owner",
    allowedModuleIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    canEdit: true,
    canApprove: true,
  },
  reviewer: {
    role: "reviewer",
    allowedModuleIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13],
    canEdit: false,
    canApprove: true,
  },
  viewer: {
    role: "viewer",
    allowedModuleIds: [1, 2, 3, 4],
    canEdit: false,
    canApprove: false,
  },
  guest: {
    role: "guest",
    allowedModuleIds: [1],
    canEdit: false,
    canApprove: false,
  },
};

const DEFAULT_MANAGED_USERS: ManagedUserRecord[] = [
  {
    id: "usr-admin-1",
    fullName: "Dr. Ananya Deshmukh",
    email: "iqac.director@acadiq.edu",
    role: "admin",
    department: "IQAC Executive Cell",
    status: "active",
    allowedModuleIds: [...ALL_MODULE_IDS],
    lastActiveAt: "2026-04-08T09:15:00Z",
  },
  {
    id: "usr-owner-2",
    fullName: "Prof. Vikramaditya Rao",
    email: "dean.research@acadiq.edu",
    role: "owner",
    department: "Office of Research & Innovation",
    status: "active",
    allowedModuleIds: [1, 2, 3, 5, 7, 10, 11],
    lastActiveAt: "2026-04-08T08:40:00Z",
  },
  {
    id: "usr-reviewer-3",
    fullName: "Dr. Meera Krishnan",
    email: "registrar.compliance@acadiq.edu",
    role: "reviewer",
    department: "Registrar & Statutory Compliance",
    status: "active",
    allowedModuleIds: [1, 2, 3, 4, 12, 13],
    lastActiveAt: "2026-04-07T16:20:00Z",
  },
  {
    id: "usr-viewer-4",
    fullName: "Arjun Menon",
    email: "audit.observer@acadiq.edu",
    role: "viewer",
    department: "Academic Audit Panel",
    status: "invited",
    allowedModuleIds: [1, 2, 3, 4],
    lastActiveAt: null,
  },
];

function createDefaultAccreditationSlice(): AccreditationControlSlice {
  return {
    autoDeriveKpis: true,
    kpis: ACCREDITATION_KPIS.map((kpi) => ({ ...kpi })),
    criteria: NAAC_CRITERIA_ITEMS.map((item) => ({ ...item })),
    gapAlerts: ACCREDITATION_GAP_ALERTS.map((alert) => ({ ...alert })),
    upcomingSubmissions: UPCOMING_SUBMISSIONS.map((sub) => ({ ...sub })),
  };
}

function createDefaultRankingSlice(): RankingControlSlice {
  return {
    autoDeriveKpis: true,
    kpis: RANKING_KPIS.map((kpi) => ({ ...kpi })),
    pillars: NIRF_PILLARS.map((pillar) => ({ ...pillar })),
    insights: RANKING_INSIGHTS.map((insight) => ({ ...insight })),
    compositeContribution: COMPOSITE_CONTRIBUTION.map((seg) => ({ ...seg })),
  };
}

function createDefaultEsgSlice(): EsgControlSlice {
  return {
    autoDeriveKpis: true,
    kpis: ESG_KPIS.map((kpi) => ({ ...kpi })),
    pillars: ESG_PILLARS.map((pillar) => ({ ...pillar })),
    notes: SUSTAINABILITY_NOTES.map((note) => ({ ...note })),
    sdgCoverage: SDG_COVERAGE_ROWS.map((row) => ({ ...row })),
  };
}

function cloneDefaultAccessPolicies(): Record<
  ManagedUserRole,
  RoleAccessPolicy
> {
  return {
    admin: {
      ...DEFAULT_ACCESS_POLICIES.admin,
      allowedModuleIds: [...DEFAULT_ACCESS_POLICIES.admin.allowedModuleIds],
    },
    owner: {
      ...DEFAULT_ACCESS_POLICIES.owner,
      allowedModuleIds: [...DEFAULT_ACCESS_POLICIES.owner.allowedModuleIds],
    },
    reviewer: {
      ...DEFAULT_ACCESS_POLICIES.reviewer,
      allowedModuleIds: [...DEFAULT_ACCESS_POLICIES.reviewer.allowedModuleIds],
    },
    viewer: {
      ...DEFAULT_ACCESS_POLICIES.viewer,
      allowedModuleIds: [...DEFAULT_ACCESS_POLICIES.viewer.allowedModuleIds],
    },
    guest: {
      ...DEFAULT_ACCESS_POLICIES.guest,
      allowedModuleIds: [...DEFAULT_ACCESS_POLICIES.guest.allowedModuleIds],
    },
  };
}

function cloneOverview(
  source: InstitutionalOverviewPayload,
): InstitutionalOverviewPayload {
  return {
    ...source,
    kpis: source.kpis.map((kpi) => ({ ...kpi })),
    frameworkReadiness: source.frameworkReadiness.map((item) => ({ ...item })),
    keyObservations: source.keyObservations.map((obs) => ({
      ...obs,
      frameworkTags: obs.frameworkTags ? [...obs.frameworkTags] : undefined,
    })),
    dataConfidenceMix: source.dataConfidenceMix.map((seg) => ({ ...seg })),
  };
}

/**
 * Builds a fresh default control state grounded in the baseline AcadIQ registries.
 */
export function createDefaultControlState(): AcadIQControlState {
  return {
    version: 1,
    autoDeriveKpis: true,
    overview: {
      ...cloneOverview(OVERVIEW_MOCK_DATA),
      institutionName: DEFAULT_INSTITUTION_NAME,
    },
    modules: PLATFORMS_MODULES.map((mod) => ({
      id: mod.id,
      code: mod.code,
      slug: mod.slug,
      title: mod.title,
      href: mod.href,
      status: mod.id === 1 ? "live" : "queued",
      owner: mod.id === 1 ? "IQAC Executive Cell" : "Platform Rollout Lead",
      notes: mod.subtitle,
    })),
    validationGates: VALIDATION_LEVELS.map((lvl) => ({
      level: lvl.level,
      name: lvl.name,
      costOrder: lvl.costOrder,
      rule: lvl.rule,
      example: lvl.example,
      enabled: true,
      mode: lvl.level <= 3 ? "blocking" : "advisory",
      passRatePct: [99, 96, 91, 94, 87][lvl.level - 1] ?? 90,
    })),
    connectors: DEFAULT_CONNECTORS.map((conn) => ({ ...conn })),
    domainOwners: DOMAIN_OWNERS.map((entry, idx) => ({
      id: `owner-${idx + 1}`,
      domain: entry.domain,
      owner: entry.owner,
      channel: entry.channel,
      verified: entry.domain !== "Sustainability & Energy",
    })),
    auditLog: [
      {
        id: "audit-baseline",
        timestamp: OVERVIEW_MOCK_DATA.lastUpdated,
        actor: "System Baseline",
        action: "Loaded verified institutional snapshot",
        target: "Module 01 · Overview",
      },
    ],
    managedUsers: DEFAULT_MANAGED_USERS.map((user) => ({
      ...user,
      allowedModuleIds: [...user.allowedModuleIds],
    })),
    activePreviewUserId: null,
    accessPolicies: cloneDefaultAccessPolicies(),
    accreditation: createDefaultAccreditationSlice(),
    ranking: createDefaultRankingSlice(),
    esg: createDefaultEsgSlice(),
  };
}

/**
 * Normalizes confidence mix segment percentages so they always total 100%
 * based on each segment's element count.
 */
export function normalizeConfidenceMix(
  segments: DataConfidenceSegment[],
): DataConfidenceSegment[] {
  const totalElements = segments.reduce(
    (sum, seg) => sum + Math.max(0, seg.elementCount ?? 0),
    0,
  );

  if (totalElements === 0) {
    return segments.map((seg, index) => ({
      ...seg,
      percentage: index === 0 ? 100 : 0,
    }));
  }

  const raw = segments.map((seg) => {
    const exact = (Math.max(0, seg.elementCount ?? 0) / totalElements) * 100;
    return {
      seg,
      floor: Math.floor(exact),
      remainder: exact - Math.floor(exact),
    };
  });

  let remaining = 100 - raw.reduce((sum, item) => sum + item.floor, 0);
  const byRemainder = [...raw].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < byRemainder.length && remaining > 0; i += 1) {
    byRemainder[i].floor += 1;
    remaining -= 1;
  }

  return raw.map((item) => ({
    ...item.seg,
    percentage: item.floor,
  }));
}

/**
 * Recomputes derived KPI metrics (Overall Readiness, Frameworks Tracked,
 * Open Gaps, Data Confidence) from framework readiness and confidence segments.
 */
export function recomputeDerivedKpis(
  overview: InstitutionalOverviewPayload,
): KpiMetric[] {
  const frameworks = overview.frameworkReadiness;
  const avgReadiness =
    frameworks.length > 0
      ? Math.round(
          frameworks.reduce((sum, item) => sum + item.scorePct, 0) /
            frameworks.length,
        )
      : 0;
  const totalOpenGaps = frameworks.reduce(
    (sum, item) => sum + Math.max(0, item.openGapsCount),
    0,
  );
  const verifiedPct =
    overview.dataConfidenceMix.find((seg) => seg.id === "verified")
      ?.percentage ?? 0;

  return overview.kpis.map((kpi) => {
    if (kpi.id === "overall-readiness") {
      return { ...kpi, value: avgReadiness };
    }
    if (kpi.id === "frameworks-tracked") {
      return {
        ...kpi,
        value: frameworks.length,
        subtext: frameworks.map((f) => f.shortCode).join(" · "),
      };
    }
    if (kpi.id === "open-gaps") {
      return {
        ...kpi,
        value: totalOpenGaps,
      };
    }
    if (kpi.id === "data-confidence") {
      return {
        ...kpi,
        value: `${verifiedPct}%`,
      };
    }
    return kpi;
  });
}

function clampScorePct(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function isValidReadinessStatus(value: unknown): value is ReadinessStatus {
  return value === "on_track" || value === "watch" || value === "at_risk";
}

function normalizeServerFrameworkReadiness(
  items: FrameworkReadinessItem[],
): FrameworkReadinessItem[] {
  return items.map((item) => {
    const scorePct = clampScorePct(item.scorePct);
    return {
      ...item,
      scorePct,
      openGapsCount: Math.max(0, Math.round(item.openGapsCount)),
      sharedElementsCount: Math.max(0, Math.round(item.sharedElementsCount)),
      status: isValidReadinessStatus(item.status)
        ? item.status
        : deriveReadinessStatus(scorePct),
    };
  });
}

/**
 * Updates framework readiness items while keeping derived status consistent.
 */
export function updateFrameworkStatuses(
  items: FrameworkReadinessItem[],
): FrameworkReadinessItem[] {
  return items.map((item) => {
    const scorePct = clampScorePct(item.scorePct);
    return {
      ...item,
      scorePct,
      openGapsCount: Math.max(0, Math.round(item.openGapsCount)),
      sharedElementsCount: Math.max(0, Math.round(item.sharedElementsCount)),
      status: deriveReadinessStatus(scorePct),
    };
  });
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function normalizeNaacCriteria(
  items: NaacCriterionItem[],
): NaacCriterionItem[] {
  return items.map((item) => {
    const scorePct = clampPct(item.scorePct);
    return {
      ...item,
      scorePct,
      metricsCount: Math.max(0, Math.round(item.metricsCount)),
      pendingDocs: Math.max(0, Math.round(item.pendingDocs)),
      status: deriveReadinessStatus(scorePct),
    };
  });
}

export function recomputeAccreditationKpis(
  slice: AccreditationControlSlice,
): AccreditationKpiItem[] {
  const onTrackCount = slice.criteria.filter(
    (item) => item.status === "on_track",
  ).length;
  const totalPendingDocs = slice.criteria.reduce(
    (sum, item) => sum + Math.max(0, item.pendingDocs),
    0,
  );

  return slice.kpis.map((kpi) => {
    if (kpi.id === "criteria-on-track") {
      return {
        ...kpi,
        value: String(onTrackCount),
        unit: `/ ${slice.criteria.length}`,
      };
    }
    if (kpi.id === "evidence-pending") {
      return {
        ...kpi,
        value: String(totalPendingDocs),
      };
    }
    return kpi;
  });
}

export function normalizeNirfPillars(
  items: NirfPillarItem[],
): NirfPillarItem[] {
  return items.map((item) => {
    const readinessPct = clampPct(item.readinessPct);
    return {
      ...item,
      weightPct: clampPct(item.weightPct),
      readinessPct,
      status: deriveReadinessStatus(readinessPct),
    };
  });
}

export function recomputeRankingKpis(
  slice: RankingControlSlice,
): RankingKpiItem[] {
  const totalWeight = slice.pillars.reduce(
    (sum, item) => sum + Math.max(0, item.weightPct),
    0,
  );
  const weightedSum = slice.pillars.reduce(
    (sum, item) =>
      sum + Math.max(0, item.weightPct) * clampPct(item.readinessPct),
    0,
  );
  const compositeScore = totalWeight > 0 ? weightedSum / totalWeight : 0;
  const onTrackCount = slice.pillars.filter(
    (item) => item.status === "on_track",
  ).length;

  return slice.kpis.map((kpi) => {
    if (kpi.id === "nirf-composite") {
      return {
        ...kpi,
        value: compositeScore.toFixed(1),
      };
    }
    if (kpi.id === "pillars-on-track") {
      return {
        ...kpi,
        value: String(onTrackCount),
        unit: `/ ${slice.pillars.length}`,
      };
    }
    return kpi;
  });
}

export function normalizeEsgPillars(items: EsgPillarItem[]): EsgPillarItem[] {
  return items.map((item) => {
    const scorePct = clampPct(item.scorePct);
    return {
      ...item,
      scorePct,
      status: deriveReadinessStatus(scorePct),
    };
  });
}

export function recomputeEsgKpis(slice: EsgControlSlice): EsgKpiItem[] {
  const avgScore =
    slice.pillars.length > 0
      ? Math.round(
          slice.pillars.reduce((sum, item) => sum + clampPct(item.scorePct), 0) /
            slice.pillars.length,
        )
      : 0;
  const compositeStatus = deriveReadinessStatus(avgScore);
  const statusSubtext =
    compositeStatus === "on_track"
      ? "On Track"
      : compositeStatus === "watch"
        ? "Watch"
        : "At Risk";

  return slice.kpis.map((kpi) => {
    if (kpi.id === "esg-composite") {
      return {
        ...kpi,
        value: String(avgScore),
        subtext: statusSubtext,
      };
    }
    return kpi;
  });
}

const VALID_ROLES: ManagedUserRole[] = [
  "admin",
  "owner",
  "reviewer",
  "viewer",
  "guest",
];

function isValidRole(value: unknown): value is ManagedUserRole {
  return (
    typeof value === "string" &&
    (VALID_ROLES as string[]).includes(value)
  );
}

function normalizeAllowedModuleIds(raw: unknown, fallback: number[]): number[] {
  if (!Array.isArray(raw)) {
    return [...fallback];
  }
  return raw.filter(
    (id): id is number => typeof id === "number" && Number.isFinite(id),
  );
}

function normalizeAccessPolicies(
  raw: Partial<Record<ManagedUserRole, Partial<RoleAccessPolicy>>> | undefined,
  fallback: Record<ManagedUserRole, RoleAccessPolicy>,
): Record<ManagedUserRole, RoleAccessPolicy> {
  if (!raw || typeof raw !== "object") {
    return fallback;
  }

  const next = {} as Record<ManagedUserRole, RoleAccessPolicy>;
  for (const role of VALID_ROLES) {
    const entry = raw[role];
    const base = fallback[role];
    next[role] =
      entry && typeof entry === "object"
        ? {
            role,
            allowedModuleIds: normalizeAllowedModuleIds(
              entry.allowedModuleIds,
              base.allowedModuleIds,
            ),
            canEdit:
              typeof entry.canEdit === "boolean" ? entry.canEdit : base.canEdit,
            canApprove:
              typeof entry.canApprove === "boolean"
                ? entry.canApprove
                : base.canApprove,
          }
        : {
            ...base,
            allowedModuleIds: [...base.allowedModuleIds],
          };
  }
  return next;
}

function normalizeManagedUsers(
  raw: unknown,
  fallback: ManagedUserRecord[],
): ManagedUserRecord[] {
  if (!Array.isArray(raw)) {
    return fallback;
  }
  return raw
    .filter(
      (item): item is Partial<ManagedUserRecord> =>
        Boolean(item) && typeof item === "object",
    )
    .map((item, index) => {
      const role: ManagedUserRole = isValidRole(item.role)
        ? item.role
        : "viewer";
      const status: ManagedUserStatus =
        item.status === "active" ||
        item.status === "invited" ||
        item.status === "suspended"
          ? item.status
          : "active";
      return {
        id:
          typeof item.id === "string" && item.id.trim()
            ? item.id
            : `usr-${index + 1}`,
        fullName:
          typeof item.fullName === "string" ? item.fullName : "University User",
        email: typeof item.email === "string" ? item.email : "",
        role,
        department:
          typeof item.department === "string" ? item.department : "General",
        status,
        allowedModuleIds: normalizeAllowedModuleIds(
          item.allowedModuleIds,
          DEFAULT_ACCESS_POLICIES[role].allowedModuleIds,
        ),
        lastActiveAt:
          typeof item.lastActiveAt === "string" ? item.lastActiveAt : null,
      };
    });
}

function normalizeAccreditationSlice(
  raw: Partial<AccreditationControlSlice> | undefined,
  fallback: AccreditationControlSlice,
): AccreditationControlSlice {
  if (!raw || typeof raw !== "object") {
    return fallback;
  }
  return {
    autoDeriveKpis:
      typeof raw.autoDeriveKpis === "boolean"
        ? raw.autoDeriveKpis
        : fallback.autoDeriveKpis,
    kpis: Array.isArray(raw.kpis) ? raw.kpis : fallback.kpis,
    criteria: Array.isArray(raw.criteria)
      ? normalizeNaacCriteria(raw.criteria)
      : fallback.criteria,
    gapAlerts: Array.isArray(raw.gapAlerts) ? raw.gapAlerts : fallback.gapAlerts,
    upcomingSubmissions: Array.isArray(raw.upcomingSubmissions)
      ? raw.upcomingSubmissions
      : fallback.upcomingSubmissions,
  };
}

function normalizeRankingSlice(
  raw: Partial<RankingControlSlice> | undefined,
  fallback: RankingControlSlice,
): RankingControlSlice {
  if (!raw || typeof raw !== "object") {
    return fallback;
  }
  return {
    autoDeriveKpis:
      typeof raw.autoDeriveKpis === "boolean"
        ? raw.autoDeriveKpis
        : fallback.autoDeriveKpis,
    kpis: Array.isArray(raw.kpis) ? raw.kpis : fallback.kpis,
    pillars: Array.isArray(raw.pillars)
      ? normalizeNirfPillars(raw.pillars)
      : fallback.pillars,
    insights: Array.isArray(raw.insights) ? raw.insights : fallback.insights,
    compositeContribution: Array.isArray(raw.compositeContribution)
      ? raw.compositeContribution
      : fallback.compositeContribution,
  };
}

function normalizeEsgSlice(
  raw: Partial<EsgControlSlice> | undefined,
  fallback: EsgControlSlice,
): EsgControlSlice {
  if (!raw || typeof raw !== "object") {
    return fallback;
  }
  return {
    autoDeriveKpis:
      typeof raw.autoDeriveKpis === "boolean"
        ? raw.autoDeriveKpis
        : fallback.autoDeriveKpis,
    kpis: Array.isArray(raw.kpis) ? raw.kpis : fallback.kpis,
    pillars: Array.isArray(raw.pillars)
      ? normalizeEsgPillars(raw.pillars)
      : fallback.pillars,
    notes: Array.isArray(raw.notes) ? raw.notes : fallback.notes,
    sdgCoverage: Array.isArray(raw.sdgCoverage)
      ? raw.sdgCoverage
      : fallback.sdgCoverage,
  };
}

function normalizeParsedControlState(
  parsed: Partial<AcadIQControlState> | null | undefined,
): AcadIQControlState | null {
  if (!parsed || parsed.version !== 1 || !parsed.overview) {
    return null;
  }

  const ov = parsed.overview as Partial<InstitutionalOverviewPayload>;
  const hasAllBaseArrays =
    Array.isArray(ov.kpis) &&
    Array.isArray(ov.frameworkReadiness) &&
    Array.isArray(ov.keyObservations) &&
    Array.isArray(ov.dataConfidenceMix) &&
    Array.isArray(parsed.modules) &&
    Array.isArray(parsed.validationGates) &&
    Array.isArray(parsed.connectors) &&
    Array.isArray(parsed.domainOwners) &&
    Array.isArray(parsed.auditLog) &&
    typeof parsed.autoDeriveKpis === "boolean" &&
    typeof ov.institutionName === "string" &&
    typeof ov.briefLabel === "string" &&
    typeof ov.dataLayerStatus === "string" &&
    typeof ov.reportingCycle === "string" &&
    typeof ov.lastUpdated === "string";

  const hasExtendedSlices =
    Array.isArray(parsed.managedUsers) &&
    Boolean(parsed.accessPolicies) &&
    Boolean(parsed.accreditation) &&
    Boolean(parsed.ranking) &&
    Boolean(parsed.esg);

  const defaults =
    hasAllBaseArrays && hasExtendedSlices ? null : createDefaultControlState();

  const fallbackUsers = defaults ? defaults.managedUsers : [];
  const fallbackPolicies = defaults
    ? defaults.accessPolicies
    : cloneDefaultAccessPolicies();
  const fallbackAccreditation = defaults
    ? defaults.accreditation
    : createDefaultAccreditationSlice();
  const fallbackRanking = defaults
    ? defaults.ranking
    : createDefaultRankingSlice();
  const fallbackEsg = defaults ? defaults.esg : createDefaultEsgSlice();

  const managedUsers = normalizeManagedUsers(parsed.managedUsers, fallbackUsers);
  const activePreviewUserId =
    typeof parsed.activePreviewUserId === "string" &&
    parsed.activePreviewUserId.trim()
      ? parsed.activePreviewUserId
      : null;
  const accessPolicies = normalizeAccessPolicies(
    parsed.accessPolicies,
    fallbackPolicies,
  );
  const accreditation = normalizeAccreditationSlice(
    parsed.accreditation,
    fallbackAccreditation,
  );
  const ranking = normalizeRankingSlice(parsed.ranking, fallbackRanking);
  const esg = normalizeEsgSlice(parsed.esg, fallbackEsg);

  if (hasAllBaseArrays) {
    const normalizedInstitutionName =
      (ov.institutionName as string).trim() || DEFAULT_INSTITUTION_NAME;
    const overviewPayload: InstitutionalOverviewPayload = {
      institutionName: normalizedInstitutionName,
      briefLabel: ov.briefLabel as string,
      dataLayerStatus: ov.dataLayerStatus as string,
      reportingCycle: ov.reportingCycle as string,
      lastUpdated: ov.lastUpdated as string,
      kpis: ov.kpis as KpiMetric[],
      frameworkReadiness: normalizeServerFrameworkReadiness(
        ov.frameworkReadiness as FrameworkReadinessItem[],
      ),
      keyObservations: ov.keyObservations as KeyObservationItem[],
      dataConfidenceMix: ov.dataConfidenceMix as DataConfidenceSegment[],
    };
    if (typeof ov.isEmptyWorkspace === "boolean") {
      overviewPayload.isEmptyWorkspace = ov.isEmptyWorkspace;
    }

    return {
      version: 1,
      autoDeriveKpis: parsed.autoDeriveKpis as boolean,
      overview: overviewPayload,
      modules: parsed.modules as ModuleControlRecord[],
      validationGates: parsed.validationGates as ValidationGateControl[],
      connectors: parsed.connectors as DataConnectorControl[],
      domainOwners: parsed.domainOwners as DomainOwnerControl[],
      auditLog: parsed.auditLog as AdminAuditEntry[],
      managedUsers,
      activePreviewUserId,
      accessPolicies,
      accreditation,
      ranking,
      esg,
    };
  }

  const safeDefaults = defaults!;
  const fallbackInstitutionName =
    typeof ov.institutionName === "string" && ov.institutionName.trim()
      ? ov.institutionName
      : safeDefaults.overview.institutionName;
  return {
    version: 1,
    autoDeriveKpis:
      typeof parsed.autoDeriveKpis === "boolean"
        ? parsed.autoDeriveKpis
        : safeDefaults.autoDeriveKpis,
    overview: {
      ...safeDefaults.overview,
      ...ov,
      institutionName: fallbackInstitutionName,
      kpis: Array.isArray(ov.kpis) ? ov.kpis : safeDefaults.overview.kpis,
      frameworkReadiness: Array.isArray(ov.frameworkReadiness)
        ? normalizeServerFrameworkReadiness(ov.frameworkReadiness)
        : safeDefaults.overview.frameworkReadiness,
      keyObservations: Array.isArray(ov.keyObservations)
        ? ov.keyObservations
        : safeDefaults.overview.keyObservations,
      dataConfidenceMix: Array.isArray(ov.dataConfidenceMix)
        ? ov.dataConfidenceMix
        : safeDefaults.overview.dataConfidenceMix,
    },
    modules: Array.isArray(parsed.modules)
      ? parsed.modules
      : safeDefaults.modules,
    validationGates: Array.isArray(parsed.validationGates)
      ? parsed.validationGates
      : safeDefaults.validationGates,
    connectors: Array.isArray(parsed.connectors)
      ? parsed.connectors
      : safeDefaults.connectors,
    domainOwners: Array.isArray(parsed.domainOwners)
      ? parsed.domainOwners
      : safeDefaults.domainOwners,
    auditLog: Array.isArray(parsed.auditLog)
      ? parsed.auditLog
      : safeDefaults.auditLog,
    managedUsers,
    activePreviewUserId,
    accessPolicies,
    accreditation,
    ranking,
    esg,
  };
}

function parseControlStateRaw(raw: string | null): AcadIQControlState | null {
  if (!raw) {
    return null;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<AcadIQControlState>;
    return normalizeParsedControlState(parsed);
  } catch {
    return null;
  }
}

function safeReadRawStorage(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage.getItem(CONTROL_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function readStoredControlState(): AcadIQControlState | null {
  return parseControlStateRaw(safeReadRawStorage());
}

export function writeStoredControlState(
  state: AcadIQControlState,
  emitEvent = true,
): string | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const serialized = JSON.stringify(state);
    window.localStorage.setItem(CONTROL_STORAGE_KEY, serialized);
    if (emitEvent) {
      window.dispatchEvent(new CustomEvent(CONTROL_EVENT_NAME));
    }
    return serialized;
  } catch {
    // Ignore quota or storage restriction errors silently.
    return null;
  }
}

export function clearStoredControlState(emitEvent = true): void {
  hydratedForToken = null;
  inFlightHydrationToken = null;
  inFlightHydrationPromise = null;

  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.removeItem(CONTROL_STORAGE_KEY);
    if (emitEvent) {
      window.dispatchEvent(new CustomEvent(CONTROL_EVENT_NAME));
    }
  } catch {
    // Ignore storage errors silently.
  }
}

export function appendAuditEntry(
  log: AdminAuditEntry[],
  action: string,
  target: string,
  actor = "Platform Admin",
): AdminAuditEntry[] {
  const entry: AdminAuditEntry = {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    actor,
    action,
    target,
  };
  return [entry, ...log].slice(0, 25);
}

// ---------------------------------------------------------------------------
// Go API Integration Helpers (GET / PUT /api/v1/admin/control-state)
// ---------------------------------------------------------------------------

export interface ControlApiResult {
  ok: boolean;
  state?: AcadIQControlState;
  status?: number;
  error?: string;
}

async function extractApiError(response: Response): Promise<string> {
  try {
    const payload = (await response.json()) as {
      error?: unknown;
      message?: unknown;
    };
    if (typeof payload.error === "string" && payload.error.trim()) {
      return payload.error;
    }
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message;
    }
  } catch {
    // Ignore malformed JSON error bodies.
  }
  return response.statusText || `HTTP ${response.status}`;
}

export async function fetchControlStateFromApi(
  accessToken: string,
): Promise<ControlApiResult> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return { ok: false, error: "API base URL not configured." };
  }

  try {
    const response = await fetch(`${baseUrl}${CONTROL_STATE_ENDPOINT_PATH}`, {
      method: "GET",
      headers: buildAuthHeaders(accessToken),
      cache: "no-store",
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: await extractApiError(response),
      };
    }

    const raw: unknown = await response.json();
    const normalized = normalizeParsedControlState(
      raw as Partial<AcadIQControlState>,
    );
    if (!normalized) {
      return {
        ok: false,
        status: response.status,
        error: "Invalid control state payload returned by API.",
      };
    }

    return { ok: true, state: normalized, status: response.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

export async function saveControlStateToApi(
  state: AcadIQControlState,
  accessToken: string,
): Promise<ControlApiResult> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return { ok: false, error: "API base URL not configured." };
  }

  try {
    const response = await fetch(`${baseUrl}${CONTROL_STATE_ENDPOINT_PATH}`, {
      method: "PUT",
      headers: buildAuthHeaders(accessToken, true),
      cache: "no-store",
      body: JSON.stringify(state),
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: await extractApiError(response),
      };
    }

    const raw: unknown = await response.json();
    const normalized = normalizeParsedControlState(
      raw as Partial<AcadIQControlState>,
    );
    return {
      ok: true,
      state: normalized ?? state,
      status: response.status,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

// ---------------------------------------------------------------------------
// Shared External Store Singleton (eliminates per-hook duplicate parsing &
// side-effects inside React setState updaters)
// ---------------------------------------------------------------------------

const SERVER_SNAPSHOT: ControlStoreSnapshot = {
  state: createDefaultControlState(),
  hasPersistedOverrides: false,
  syncStatus: "local-only",
  syncError: null,
  isHydrating: false,
  lastSyncedAt: null,
};

let storeSnapshot: ControlStoreSnapshot = SERVER_SNAPSHOT;
let lastKnownStorageRaw: string | null | undefined = undefined;
const fullListeners = new Set<() => void>();
const overviewListeners = new Set<() => void>();
const shellMetaListeners = new Set<() => void>();

let windowListenersAttached = false;
let hydratedForToken: string | null = null;
let inFlightHydrationToken: string | null = null;
let inFlightHydrationPromise: Promise<void> | null = null;
let apiPutTimer: ReturnType<typeof setTimeout> | null = null;
let pendingRemoteState: AcadIQControlState | null = null;
let revisionCounter = 0;

function totalSubscribers(): number {
  return (
    fullListeners.size + overviewListeners.size + shellMetaListeners.size
  );
}

function getServerSnapshot(): ControlStoreSnapshot {
  return SERVER_SNAPSHOT;
}

function updateSnapshot(next: ControlStoreSnapshot): void {
  const prev = storeSnapshot;
  storeSnapshot = next;

  for (const listener of fullListeners) {
    listener();
  }

  if (
    prev.hasPersistedOverrides !== next.hasPersistedOverrides ||
    prev.state.overview !== next.state.overview
  ) {
    for (const listener of overviewListeners) {
      listener();
    }
  }

  if (
    prev.hasPersistedOverrides !== next.hasPersistedOverrides ||
    prev.state.overview.institutionName !==
      next.state.overview.institutionName ||
    prev.state.overview.dataLayerStatus !== next.state.overview.dataLayerStatus
  ) {
    for (const listener of shellMetaListeners) {
      listener();
    }
  }
}

function syncSnapshotFromStorage(raw: string | null): void {
  lastKnownStorageRaw = raw;
  const parsed = parseControlStateRaw(raw);
  if (parsed) {
    updateSnapshot({
      state: parsed,
      hasPersistedOverrides: true,
      syncStatus: storeSnapshot.syncStatus === "synced" ? "synced" : "local-only",
      syncError: null,
      isHydrating: storeSnapshot.isHydrating,
      lastSyncedAt: storeSnapshot.lastSyncedAt,
    });
  } else {
    updateSnapshot({
      state: createDefaultControlState(),
      hasPersistedOverrides: false,
      syncStatus: "local-only",
      syncError: null,
      isHydrating: false,
      lastSyncedAt: null,
    });
  }
}

function getClientSnapshot(): ControlStoreSnapshot {
  // Detect external localStorage changes/clears while unmounted (e.g. test cleanup).
  if (totalSubscribers() === 0 && typeof window !== "undefined") {
    const raw = safeReadRawStorage();
    if (raw !== lastKnownStorageRaw) {
      lastKnownStorageRaw = raw;
      const parsed = parseControlStateRaw(raw);
      storeSnapshot = parsed
        ? {
            state: parsed,
            hasPersistedOverrides: true,
            syncStatus: "local-only",
            syncError: null,
            isHydrating: false,
            lastSyncedAt: null,
          }
        : {
            state: createDefaultControlState(),
            hasPersistedOverrides: false,
            syncStatus: "local-only",
            syncError: null,
            isHydrating: false,
            lastSyncedAt: null,
          };
    }
  }
  return storeSnapshot;
}

const handleStorageEvent = (event: StorageEvent) => {
  if (event.key === null || event.key === CONTROL_STORAGE_KEY) {
    syncSnapshotFromStorage(safeReadRawStorage());
  }
};

const handleControlCustomEvent = () => {
  syncSnapshotFromStorage(safeReadRawStorage());
};

function attachWindowListenersIfNeeded(): void {
  if (windowListenersAttached || typeof window === "undefined") {
    return;
  }
  windowListenersAttached = true;
  window.addEventListener(CONTROL_EVENT_NAME, handleControlCustomEvent);
  window.addEventListener("storage", handleStorageEvent);
}

function detachWindowListenersIfIdle(): void {
  if (
    !windowListenersAttached ||
    totalSubscribers() > 0 ||
    typeof window === "undefined"
  ) {
    return;
  }
  windowListenersAttached = false;
  window.removeEventListener(CONTROL_EVENT_NAME, handleControlCustomEvent);
  window.removeEventListener("storage", handleStorageEvent);
}

export async function hydrateControlStateFromApi(
  explicitToken?: string | null,
): Promise<void> {
  if (typeof window === "undefined") {
    return;
  }

  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    return;
  }

  const token = explicitToken ?? (await getSupabaseAccessToken());
  if (!token) {
    return;
  }

  if (inFlightHydrationToken === token && inFlightHydrationPromise) {
    return inFlightHydrationPromise;
  }

  inFlightHydrationToken = token;
  const startRevision = revisionCounter;
  updateSnapshot({
    ...storeSnapshot,
    isHydrating: true,
    syncError: null,
  });

  const runHydration = (async () => {
    try {
      const result = await fetchControlStateFromApi(token);
      if (revisionCounter !== startRevision) {
        // User already made newer local edits or auth state changed while GET was in flight.
        if (storeSnapshot.isHydrating) {
          updateSnapshot({
            ...storeSnapshot,
            isHydrating: false,
          });
        }
        return;
      }

      if (result.ok && result.state) {
        hydratedForToken = token;
        const serialized = writeStoredControlState(result.state, false);
        lastKnownStorageRaw = serialized;
        updateSnapshot({
          state: result.state,
          hasPersistedOverrides: true,
          syncStatus: "synced",
          syncError: null,
          isHydrating: false,
          lastSyncedAt: new Date().toISOString(),
        });
        return;
      }

      if (result.status === 401 || result.status === 403) {
        hydratedForToken = null;
      }
      updateSnapshot({
        ...storeSnapshot,
        syncStatus: "error",
        syncError:
          result.error ??
          (result.status === 401 || result.status === 403
            ? "Authentication required to sync with API."
            : "Failed to load control state from API."),
        isHydrating: false,
      });
    } finally {
      if (inFlightHydrationToken === token) {
        inFlightHydrationToken = null;
        inFlightHydrationPromise = null;
      }
    }
  })();

  inFlightHydrationPromise = runHydration;
  return runHydration;
}

function ensureApiHydrationStarted(): void {
  if (typeof window === "undefined" || !getApiBaseUrl()) {
    return;
  }
  void getSupabaseAccessToken().then((token) => {
    if (!token) {
      return;
    }
    if (hydratedForToken === token || inFlightHydrationToken === token) {
      return;
    }
    void hydrateControlStateFromApi(token);
  });
}

async function flushRemoteSave(targetRevision: number): Promise<void> {
  const stateToSave = pendingRemoteState;
  if (!stateToSave) {
    return;
  }

  const baseUrl = getApiBaseUrl();
  if (!baseUrl) {
    pendingRemoteState = null;
    updateSnapshot({
      ...storeSnapshot,
      syncStatus: "local-only",
      syncError: null,
    });
    return;
  }

  const token = await getSupabaseAccessToken();
  if (!token) {
    pendingRemoteState = null;
    updateSnapshot({
      ...storeSnapshot,
      syncStatus: "local-only",
      syncError: null,
    });
    return;
  }

  updateSnapshot({
    ...storeSnapshot,
    syncStatus: "saving",
    syncError: null,
  });

  const result = await saveControlStateToApi(stateToSave, token);
  if (revisionCounter !== targetRevision) {
    // Newer mutation queued; let the newer flush determine final sync status.
    return;
  }

  pendingRemoteState = null;

  if (result.ok) {
    const nextState = result.state ?? storeSnapshot.state;
    const serialized = writeStoredControlState(nextState, false);
    lastKnownStorageRaw = serialized;
    updateSnapshot({
      state: nextState,
      hasPersistedOverrides: true,
      syncStatus: "synced",
      syncError: null,
      isHydrating: storeSnapshot.isHydrating,
      lastSyncedAt: new Date().toISOString(),
    });
    return;
  }

  const errorMessage =
    result.status === 403
      ? "Admin role required to save server overrides (kept locally)."
      : result.status === 401
        ? "Session expired — sign in to persist overrides to server."
        : (result.error ?? "Failed to sync control state to API.");

  updateSnapshot({
    ...storeSnapshot,
    syncStatus: "error",
    syncError: errorMessage,
  });
}

function scheduleRemoteSave(nextState: AcadIQControlState, immediate = false): void {
  if (typeof window === "undefined" || !getApiBaseUrl()) {
    return;
  }

  pendingRemoteState = nextState;
  const targetRevision = revisionCounter;

  if (apiPutTimer !== null) {
    clearTimeout(apiPutTimer);
    apiPutTimer = null;
  }

  if (immediate) {
    void flushRemoteSave(targetRevision);
    return;
  }

  apiPutTimer = setTimeout(() => {
    apiPutTimer = null;
    void flushRemoteSave(targetRevision);
  }, API_PUT_DEBOUNCE_MS);
}

function subscribeChannel(
  channel: Set<() => void>,
  listener: () => void,
): () => void {
  attachWindowListenersIfNeeded();
  channel.add(listener);
  ensureApiHydrationStarted();

  return () => {
    channel.delete(listener);
    detachWindowListenersIfIdle();
  };
}

function subscribeFull(listener: () => void): () => void {
  return subscribeChannel(fullListeners, listener);
}

function subscribeOverview(listener: () => void): () => void {
  return subscribeChannel(overviewListeners, listener);
}

function subscribeShellMeta(listener: () => void): () => void {
  return subscribeChannel(shellMetaListeners, listener);
}

function commitStoreState(
  updater: (prev: AcadIQControlState) => AcadIQControlState,
  audit?: { action: string; target: string },
  options?: { immediateSync?: boolean },
): void {
  const prev = storeSnapshot.state;
  const nextBase = updater(prev);
  const frameworksChanged =
    nextBase.overview.frameworkReadiness !== prev.overview.frameworkReadiness;
  const confidenceMixChanged =
    nextBase.overview.dataConfidenceMix !== prev.overview.dataConfidenceMix;
  const autoDeriveToggledOn = nextBase.autoDeriveKpis && !prev.autoDeriveKpis;

  const normalizedFrameworks = frameworksChanged
    ? updateFrameworkStatuses(nextBase.overview.frameworkReadiness)
    : nextBase.overview.frameworkReadiness;
  const normalizedMix = confidenceMixChanged
    ? normalizeConfidenceMix(nextBase.overview.dataConfidenceMix)
    : nextBase.overview.dataConfidenceMix;

  let nextOverview: InstitutionalOverviewPayload = {
    ...nextBase.overview,
    frameworkReadiness: normalizedFrameworks,
    dataConfidenceMix: normalizedMix,
    lastUpdated: new Date().toISOString(),
  };

  // Preserve server-computed empirical KPIs when unrelated control fields change,
  // or when toggling auto-derive back on against a live backend API.
  if (
    nextBase.autoDeriveKpis &&
    (frameworksChanged ||
      confidenceMixChanged ||
      (autoDeriveToggledOn && !getApiBaseUrl()))
  ) {
    nextOverview = {
      ...nextOverview,
      kpis: recomputeDerivedKpis(nextOverview),
    };
  }

  let nextAccreditation: AccreditationControlSlice = {
    ...nextBase.accreditation,
    criteria: normalizeNaacCriteria(nextBase.accreditation.criteria),
  };
  if (nextAccreditation.autoDeriveKpis) {
    nextAccreditation = {
      ...nextAccreditation,
      kpis: recomputeAccreditationKpis(nextAccreditation),
    };
  }

  let nextRanking: RankingControlSlice = {
    ...nextBase.ranking,
    pillars: normalizeNirfPillars(nextBase.ranking.pillars),
  };
  if (nextRanking.autoDeriveKpis) {
    nextRanking = {
      ...nextRanking,
      kpis: recomputeRankingKpis(nextRanking),
    };
  }

  let nextEsg: EsgControlSlice = {
    ...nextBase.esg,
    pillars: normalizeEsgPillars(nextBase.esg.pillars),
  };
  if (nextEsg.autoDeriveKpis) {
    nextEsg = {
      ...nextEsg,
      kpis: recomputeEsgKpis(nextEsg),
    };
  }

  const nextState: AcadIQControlState = {
    ...nextBase,
    overview: nextOverview,
    accreditation: nextAccreditation,
    ranking: nextRanking,
    esg: nextEsg,
    auditLog: audit
      ? appendAuditEntry(nextBase.auditLog, audit.action, audit.target)
      : nextBase.auditLog,
  };

  revisionCounter += 1;
  const serialized = writeStoredControlState(nextState, false);
  lastKnownStorageRaw = serialized;

  updateSnapshot({
    state: nextState,
    hasPersistedOverrides: true,
    syncStatus: getApiBaseUrl() ? storeSnapshot.syncStatus : "local-only",
    syncError: null,
    isHydrating: storeSnapshot.isHydrating,
    lastSyncedAt: storeSnapshot.lastSyncedAt,
  });

  scheduleRemoteSave(nextState, options?.immediateSync ?? false);
}

function resetStoreState(): void {
  if (apiPutTimer !== null) {
    clearTimeout(apiPutTimer);
    apiPutTimer = null;
  }
  pendingRemoteState = null;
  revisionCounter += 1;

  clearStoredControlState(false);
  lastKnownStorageRaw = null;

  const defaultState = createDefaultControlState();
  updateSnapshot({
    state: defaultState,
    hasPersistedOverrides: false,
    syncStatus: "local-only",
    syncError: null,
    isHydrating: false,
    lastSyncedAt: null,
  });
}

/**
 * Resets the in-memory control store cache, localStorage overrides, and
 * API hydration latch.
 */
export function resetControlCache(): void {
  resetStoreState();
}

/**
 * Clears all persisted and in-memory tenant control state and session identity
 * markers when authentication state changes (sign-out or user/tenant switch).
 */
export function clearControlStateOnAuthChange(): void {
  resetStoreState();
  clearSessionIdentity();
}

/**
 * Hydration-safe hook syncing AcadIQ admin state via a shared external store,
 * localStorage cache, and authenticated Go API (`GET` / `PUT /api/v1/admin/control-state`).
 */
export function useAcadIQControlState() {
  const snapshot = useSyncExternalStore(
    subscribeFull,
    getClientSnapshot,
    getServerSnapshot,
  );

  const commitState = useCallback(
    (
      updater: (prev: AcadIQControlState) => AcadIQControlState,
      audit?: { action: string; target: string },
    ) => {
      commitStoreState(updater, audit);
    },
    [],
  );

  const resetState = useCallback(() => {
    resetStoreState();
  }, []);

  const runValidationSweep = useCallback(() => {
    commitStoreState(
      (prev) => ({
        ...prev,
        overview: {
          ...prev.overview,
          dataLayerStatus: "Live Data Layer",
        },
        connectors: prev.connectors.map((conn) => ({
          ...conn,
          status: "connected",
          lastSyncedAt: new Date().toISOString(),
        })),
        validationGates: prev.validationGates.map((gate) => ({
          ...gate,
          passRatePct: gate.enabled
            ? Math.min(100, gate.passRatePct + (gate.passRatePct < 98 ? 1 : 0))
            : gate.passRatePct,
        })),
      }),
      {
        action: "Executed 5-level validation sweep & connector sync",
        target: "All 7 Intake Channels",
      },
      { immediateSync: true },
    );
  }, []);

  const syncConnector = useCallback((connectorId: string) => {
    commitStoreState(
      (prev) => {
        const targetConn = prev.connectors.find((c) => c.id === connectorId);
        return {
          ...prev,
          connectors: prev.connectors.map((conn) =>
            conn.id === connectorId
              ? {
                  ...conn,
                  status: "connected",
                  lastSyncedAt: new Date().toISOString(),
                  recordsSynced: conn.recordsSynced + 12,
                }
              : conn,
          ),
          auditLog: targetConn
            ? appendAuditEntry(
                prev.auditLog,
                "Synced institutional connector",
                targetConn.name,
              )
            : prev.auditLog,
        };
      },
      undefined,
      { immediateSync: true },
    );
  }, []);

  const refreshFromApi = useCallback(async () => {
    await hydrateControlStateFromApi();
  }, []);

  return {
    state: snapshot.state,
    hasPersistedOverrides: snapshot.hasPersistedOverrides,
    syncStatus: snapshot.syncStatus,
    syncError: snapshot.syncError,
    isHydrating: snapshot.isHydrating,
    lastSyncedAt: snapshot.lastSyncedAt,
    commitState,
    resetState,
    runValidationSweep,
    syncConnector,
    refreshFromApi,
  };
}

/**
 * Returns the current non-state synchronization status and hydration metadata.
 */
export function getControlSyncState(): {
  syncStatus: ControlSyncStatus;
  syncError: string | null;
  isHydrating: boolean;
  lastSyncedAt: string | null;
  hasPersistedOverrides: boolean;
} {
  return {
    syncStatus: storeSnapshot.syncStatus,
    syncError: storeSnapshot.syncError,
    isHydrating: storeSnapshot.isHydrating,
    lastSyncedAt: storeSnapshot.lastSyncedAt,
    hasPersistedOverrides: storeSnapshot.hasPersistedOverrides,
  };
}

export const hydrateControlStateFromBackend = hydrateControlStateFromApi;
export const clearControlStateCache = clearControlStateOnAuthChange;
export const useControlState = useAcadIQControlState;

/**
 * Narrow subscription returning the live synced overview payload when persisted
 * overrides exist, avoiding re-renders when unrelated admin tabs change.
 */
export function useSyncedOverviewData(
  fallbackData: InstitutionalOverviewPayload,
): InstitutionalOverviewPayload {
  const snapshot = useSyncExternalStore(
    subscribeOverview,
    getClientSnapshot,
    getServerSnapshot,
  );
  return snapshot.hasPersistedOverrides ? snapshot.state.overview : fallbackData;
}

/**
 * Narrow subscription for DashboardShell header/sidebar institution metadata.
 */
export function useDashboardShellMeta(
  defaultInstitutionName: string,
  defaultDataLayerStatus: string,
): { institutionName: string; dataLayerStatus: string } {
  const snapshot = useSyncExternalStore(
    subscribeShellMeta,
    getClientSnapshot,
    getServerSnapshot,
  );

  if (snapshot.hasPersistedOverrides) {
    return {
      institutionName: snapshot.state.overview.institutionName,
      dataLayerStatus: snapshot.state.overview.dataLayerStatus,
    };
  }

  return {
    institutionName: defaultInstitutionName,
    dataLayerStatus: defaultDataLayerStatus,
  };
}

const DEFAULT_ACCREDITATION_FALLBACK: AccreditationControlSlice =
  createDefaultAccreditationSlice();
const DEFAULT_RANKING_FALLBACK: RankingControlSlice =
  createDefaultRankingSlice();
const DEFAULT_ESG_FALLBACK: EsgControlSlice = createDefaultEsgSlice();

/**
 * Synced Module 02 (Accreditation & Quality) data hook.
 * Returns mock defaults before mount / when untouched so baseline tests stay green.
 */
export function useSyncedAccreditationData(): AccreditationControlSlice {
  const { state, hasPersistedOverrides } = useAcadIQControlState();
  return hasPersistedOverrides
    ? state.accreditation
    : DEFAULT_ACCREDITATION_FALLBACK;
}

/**
 * Synced Module 03 (Ranking Intelligence) data hook.
 * Returns mock defaults before mount / when untouched so baseline tests stay green.
 */
export function useSyncedRankingData(): RankingControlSlice {
  const { state, hasPersistedOverrides } = useAcadIQControlState();
  return hasPersistedOverrides ? state.ranking : DEFAULT_RANKING_FALLBACK;
}

/**
 * Synced Module 04 (ESG & Sustainability) data hook.
 * Returns mock defaults before mount / when untouched so baseline tests stay green.
 */
export function useSyncedEsgData(): EsgControlSlice {
  const { state, hasPersistedOverrides } = useAcadIQControlState();
  return hasPersistedOverrides ? state.esg : DEFAULT_ESG_FALLBACK;
}

export function createNewObservation(
  partial: Omit<KeyObservationItem, "id">,
): KeyObservationItem {
  return {
    ...partial,
    id: `obs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  };
}
