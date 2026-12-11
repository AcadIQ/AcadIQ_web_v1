"use client";

import { useCallback, useSyncExternalStore } from "react";
import { DOMAIN_OWNERS, VALIDATION_LEVELS } from "@/data/controlDefaults";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";
import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";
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
} from "@/types/institutional";

export const CONTROL_STORAGE_KEY = "acadiq_control_state_v1";
const CONTROL_EVENT_NAME = "acadiq-control-state-changed";
const CONTROL_STATE_ENDPOINT_PATH = "/api/v1/admin/control-state";
const API_PUT_DEBOUNCE_MS = 450;

export type ModuleRolloutStatus = "live" | "queued" | "maintenance";
export type ValidationGateMode = "blocking" | "advisory";
export type ConnectorStatus = "connected" | "syncing" | "attention";
export type ControlSyncStatus = "synced" | "saving" | "local-only" | "error";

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

export interface ControlStoreSnapshot {
  state: AcadIQControlState;
  hasPersistedOverrides: boolean;
  syncStatus: ControlSyncStatus;
  syncError: string | null;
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

function normalizeParsedControlState(
  parsed: Partial<AcadIQControlState> | null | undefined,
): AcadIQControlState | null {
  if (!parsed || parsed.version !== 1 || !parsed.overview) {
    return null;
  }

  const ov = parsed.overview as Partial<InstitutionalOverviewPayload>;
  const hasAllArrays =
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

  if (hasAllArrays) {
    return {
      version: 1,
      autoDeriveKpis: parsed.autoDeriveKpis as boolean,
      overview: {
        institutionName: ov.institutionName as string,
        briefLabel: ov.briefLabel as string,
        dataLayerStatus: ov.dataLayerStatus as string,
        reportingCycle: ov.reportingCycle as string,
        lastUpdated: ov.lastUpdated as string,
        kpis: ov.kpis as KpiMetric[],
        frameworkReadiness: updateFrameworkStatuses(
          ov.frameworkReadiness as FrameworkReadinessItem[],
        ),
        keyObservations: ov.keyObservations as KeyObservationItem[],
        dataConfidenceMix: ov.dataConfidenceMix as DataConfidenceSegment[],
      },
      modules: parsed.modules as ModuleControlRecord[],
      validationGates: parsed.validationGates as ValidationGateControl[],
      connectors: parsed.connectors as DataConnectorControl[],
      domainOwners: parsed.domainOwners as DomainOwnerControl[],
      auditLog: parsed.auditLog as AdminAuditEntry[],
    };
  }

  // Lazy fallback: allocate defaults only when any required field is missing.
  const defaults = createDefaultControlState();
  return {
    version: 1,
    autoDeriveKpis:
      typeof parsed.autoDeriveKpis === "boolean"
        ? parsed.autoDeriveKpis
        : defaults.autoDeriveKpis,
    overview: {
      ...defaults.overview,
      ...ov,
      kpis: Array.isArray(ov.kpis) ? ov.kpis : defaults.overview.kpis,
      frameworkReadiness: Array.isArray(ov.frameworkReadiness)
        ? updateFrameworkStatuses(ov.frameworkReadiness)
        : defaults.overview.frameworkReadiness,
      keyObservations: Array.isArray(ov.keyObservations)
        ? ov.keyObservations
        : defaults.overview.keyObservations,
      dataConfidenceMix: Array.isArray(ov.dataConfidenceMix)
        ? ov.dataConfidenceMix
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
    auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog : defaults.auditLog,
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
};

let storeSnapshot: ControlStoreSnapshot = SERVER_SNAPSHOT;
let lastKnownStorageRaw: string | null | undefined = undefined;
const fullListeners = new Set<() => void>();
const overviewListeners = new Set<() => void>();
const shellMetaListeners = new Set<() => void>();

let windowListenersAttached = false;
let hydratedForToken: string | null = null;
let inFlightHydrationToken: string | null = null;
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
    });
  } else {
    updateSnapshot({
      state: createDefaultControlState(),
      hasPersistedOverrides: false,
      syncStatus: "local-only",
      syncError: null,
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
          }
        : {
            state: createDefaultControlState(),
            hasPersistedOverrides: false,
            syncStatus: "local-only",
            syncError: null,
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

  if (inFlightHydrationToken === token) {
    return;
  }

  inFlightHydrationToken = token;
  const startRevision = revisionCounter;

  try {
    const result = await fetchControlStateFromApi(token);
    if (revisionCounter !== startRevision) {
      // User already made newer local edits or auth state changed while GET was in flight.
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
      });
      return;
    }

    if (result.status === 401 || result.status === 403) {
      hydratedForToken = null;
      updateSnapshot({
        ...storeSnapshot,
        syncStatus: "error",
        syncError: result.error ?? "Authentication required to sync with API.",
      });
    }
  } finally {
    if (inFlightHydrationToken === token) {
      inFlightHydrationToken = null;
    }
  }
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

  revisionCounter += 1;
  const serialized = writeStoredControlState(nextState, false);
  lastKnownStorageRaw = serialized;

  updateSnapshot({
    state: nextState,
    hasPersistedOverrides: true,
    syncStatus: getApiBaseUrl() ? storeSnapshot.syncStatus : "local-only",
    syncError: null,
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
    commitState,
    resetState,
    runValidationSweep,
    syncConnector,
    refreshFromApi,
  };
}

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

export function createNewObservation(
  partial: Omit<KeyObservationItem, "id">,
): KeyObservationItem {
  return {
    ...partial,
    id: `obs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  };
}
