"use client";

import { useCallback, useEffect, useState } from "react";
import { DOMAIN_OWNERS, VALIDATION_LEVELS } from "@/data/acadiqData";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";
import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";
import { deriveReadinessStatus } from "@/lib/api/overview";
import type {
  DataConfidenceSegment,
  FrameworkReadinessItem,
  InstitutionalOverviewPayload,
  KeyObservationItem,
  KpiMetric,
} from "@/types/institutional";

export const CONTROL_STORAGE_KEY = "acadiq_control_state_v1";
const CONTROL_EVENT_NAME = "acadiq-control-state-changed";

export type ModuleRolloutStatus = "live" | "queued" | "maintenance";
export type ValidationGateMode = "blocking" | "advisory";
export type ConnectorStatus = "connected" | "syncing" | "attention";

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
    overview: cloneOverview(OVERVIEW_MOCK_DATA),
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
    const exact = ((Math.max(0, seg.elementCount ?? 0)) / totalElements) * 100;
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

/**
 * Updates framework readiness items while keeping derived status consistent.
 */
export function updateFrameworkStatuses(
  items: FrameworkReadinessItem[],
): FrameworkReadinessItem[] {
  return items.map((item) => ({
    ...item,
    scorePct: Math.max(0, Math.min(100, Math.round(item.scorePct))),
    openGapsCount: Math.max(0, Math.round(item.openGapsCount)),
    sharedElementsCount: Math.max(0, Math.round(item.sharedElementsCount)),
    status: deriveReadinessStatus(item.scorePct),
  }));
}

export function readStoredControlState(): AcadIQControlState | null {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const raw = window.localStorage.getItem(CONTROL_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<AcadIQControlState>;
    if (!parsed || parsed.version !== 1 || !parsed.overview) {
      return null;
    }

    const defaults = createDefaultControlState();
    return {
      version: 1,
      autoDeriveKpis:
        typeof parsed.autoDeriveKpis === "boolean"
          ? parsed.autoDeriveKpis
          : defaults.autoDeriveKpis,
      overview: {
        ...defaults.overview,
        ...parsed.overview,
        kpis: Array.isArray(parsed.overview.kpis)
          ? parsed.overview.kpis
          : defaults.overview.kpis,
        frameworkReadiness: Array.isArray(parsed.overview.frameworkReadiness)
          ? updateFrameworkStatuses(parsed.overview.frameworkReadiness)
          : defaults.overview.frameworkReadiness,
        keyObservations: Array.isArray(parsed.overview.keyObservations)
          ? parsed.overview.keyObservations
          : defaults.overview.keyObservations,
        dataConfidenceMix: Array.isArray(parsed.overview.dataConfidenceMix)
          ? parsed.overview.dataConfidenceMix
          : defaults.overview.dataConfidenceMix,
      },
      modules: Array.isArray(parsed.modules) ? parsed.modules : defaults.modules,
      validationGates: Array.isArray(parsed.validationGates)
        ? parsed.validationGates
        : defaults.validationGates,
      connectors: Array.isArray(parsed.connectors)
        ? parsed.connectors
        : defaults.connectors,
      domainOwners: Array.isArray(parsed.domainOwners)
        ? parsed.domainOwners
        : defaults.domainOwners,
      auditLog: Array.isArray(parsed.auditLog)
        ? parsed.auditLog
        : defaults.auditLog,
    };
  } catch {
    return null;
  }
}

export function writeStoredControlState(state: AcadIQControlState): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(CONTROL_STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent(CONTROL_EVENT_NAME));
  } catch {
    // Ignore quota or storage restriction errors silently.
  }
}

export function clearStoredControlState(): void {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.removeItem(CONTROL_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(CONTROL_EVENT_NAME));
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

/**
 * Hydration-safe hook syncing AcadIQ admin state via localStorage and
 * cross-component / cross-tab events.
 */
export function useAcadIQControlState() {
  const [state, setState] = useState<AcadIQControlState>(() =>
    createDefaultControlState(),
  );
  const [hasPersistedOverrides, setHasPersistedOverrides] = useState(false);

  useEffect(() => {
    const syncFromStorage = () => {
      const stored = readStoredControlState();
      if (stored) {
        setState(stored);
        setHasPersistedOverrides(true);
      } else {
        setState(createDefaultControlState());
        setHasPersistedOverrides(false);
      }
    };

    syncFromStorage();

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === CONTROL_STORAGE_KEY) {
        syncFromStorage();
      }
    };

    window.addEventListener(CONTROL_EVENT_NAME, syncFromStorage);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(CONTROL_EVENT_NAME, syncFromStorage);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  const commitState = useCallback(
    (
      updater: (prev: AcadIQControlState) => AcadIQControlState,
      audit?: { action: string; target: string },
    ) => {
      setState((prev) => {
        const nextBase = updater(prev);
        const normalizedFrameworks = updateFrameworkStatuses(
          nextBase.overview.frameworkReadiness,
        );
        const normalizedMix = normalizeConfidenceMix(
          nextBase.overview.dataConfidenceMix,
        );

        let nextOverview: InstitutionalOverviewPayload = {
          ...nextBase.overview,
          frameworkReadiness: normalizedFrameworks,
          dataConfidenceMix: normalizedMix,
          lastUpdated: new Date().toISOString(),
        };

        if (nextBase.autoDeriveKpis) {
          nextOverview = {
            ...nextOverview,
            kpis: recomputeDerivedKpis(nextOverview),
          };
        }

        const nextState: AcadIQControlState = {
          ...nextBase,
          overview: nextOverview,
          auditLog: audit
            ? appendAuditEntry(nextBase.auditLog, audit.action, audit.target)
            : nextBase.auditLog,
        };

        writeStoredControlState(nextState);
        setHasPersistedOverrides(true);
        return nextState;
      });
    },
    [],
  );

  const resetState = useCallback(() => {
    clearStoredControlState();
    setState(createDefaultControlState());
    setHasPersistedOverrides(false);
  }, []);

  const runValidationSweep = useCallback(() => {
    commitState(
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
    );
  }, [commitState]);

  const syncConnector = useCallback(
    (connectorId: string) => {
      commitState(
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
      );
    },
    [commitState],
  );

  return {
    state,
    hasPersistedOverrides,
    commitState,
    resetState,
    runValidationSweep,
    syncConnector,
  };
}

/**
 * Returns the live synced overview payload when persisted overrides exist,
 * preserving the server/test prop payload before mount or when untouched.
 */
export function useSyncedOverviewData(
  fallbackData: InstitutionalOverviewPayload,
): InstitutionalOverviewPayload {
  const { state, hasPersistedOverrides } = useAcadIQControlState();
  return hasPersistedOverrides ? state.overview : fallbackData;
}

export function createNewObservation(
  partial: Omit<KeyObservationItem, "id">,
): KeyObservationItem {
  return {
    ...partial,
    id: `obs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  };
}
