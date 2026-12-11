"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  Building2,
  CheckCircle2,
  Download,
  Gauge,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import {
  createNewObservation,
  useAcadIQControlState,
  type ControlSyncStatus,
} from "@/lib/admin/controlStore";
import { fetchAuthMe } from "@/lib/api/auth";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  getSupabaseAccessToken,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";
import { SystemCycleTab } from "./SystemCycleTab";
import { KpisReadinessTab } from "./KpisReadinessTab";
import { ObservationsTab } from "./ObservationsTab";
import { ModulesOwnersTab } from "./ModulesOwnersTab";
import { ValidationGatesTab } from "./ValidationGatesTab";
import { ModulesDataTab } from "./ModulesDataTab";
import { UsersTab } from "./UsersTab";

type AdminTabId =
  | "system"
  | "kpis"
  | "observations"
  | "modules"
  | "modules-data"
  | "validation"
  | "users";

const ADMIN_TABS: {
  id: AdminTabId;
  label: string;
  Icon: typeof Building2;
}[] = [
  { id: "system", label: "System & Cycle", Icon: Building2 },
  { id: "kpis", label: "KPIs & Readiness", Icon: Gauge },
  { id: "observations", label: "Observations", Icon: BellRing },
  { id: "modules", label: "Modules & Owners", Icon: Layers },
  { id: "modules-data", label: "Modules 02–04 Data", Icon: SlidersHorizontal },
  { id: "validation", label: "5-Level Validation", Icon: ShieldCheck },
  { id: "users", label: "Access & Users", Icon: Users },
];

const ADMIN_TAB_LABELS: Record<AdminTabId, string> = {
  system: "System & Cycle",
  kpis: "KPIs & Readiness",
  observations: "Observations",
  modules: "Modules & Owners",
  "modules-data": "Modules 02–04 Data",
  validation: "5-Level Validation",
  users: "Access & Users",
};

const SYNC_STATUS_BADGE: Record<
  ControlSyncStatus,
  { label: string; classes: string }
> = {
  synced: {
    label: "API Synced",
    classes: "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]",
  },
  saving: {
    label: "Saving to API...",
    classes: "border-[#FFBA09]/65 bg-[#FFBA09]/18 text-[#0F172A]",
  },
  "local-only": {
    label: "Browser Session",
    classes: "border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]",
  },
  error: {
    label: "Sync Warning",
    classes: "border-red-200 bg-red-50 text-red-700",
  },
};

/**
 * Full-platform administration workspace controlling institutional settings,
 * overview metrics, framework readiness, observations, modules, owners, and
 * 5-level validation gates with live browser persistence.
 */
export function AdminControlCenterView() {
  const { user, loading: authLoading } = useSupabaseAuthStatus();
  const [roleCheck, setRoleCheck] = useState<{
    userId: string;
    role: string | null;
    forbidden: boolean;
    reason?: string;
  } | null>(null);

  const apiBaseUrl = getApiBaseUrl();

  useEffect(() => {
    if (authLoading || !user || !apiBaseUrl) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      if (!token || cancelled) {
        if (!cancelled) {
          setRoleCheck({
            userId: user.id,
            role: null,
            forbidden: true,
            reason: "Missing session token for Apex Admin verification.",
          });
        }
        return;
      }

      const res = await fetchAuthMe(token);
      if (cancelled) {
        return;
      }

      if (!res.ok || !res.data) {
        setRoleCheck({
          userId: user.id,
          role: null,
          forbidden: true,
          reason:
            res.error ??
            "Your account could not be verified for Apex Admin access.",
        });
        return;
      }

      setRoleCheck({
        userId: user.id,
        role: res.data.role,
        forbidden: res.data.role !== "admin",
        reason:
          res.data.role !== "admin"
            ? `Signed in as "${res.data.role}". Only Apex Admin accounts can edit platform controls.`
            : undefined,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, user, apiBaseUrl]);

  const {
    state,
    hasPersistedOverrides,
    syncStatus,
    syncError,
    commitState,
    resetState,
    runValidationSweep,
    syncConnector,
  } = useAcadIQControlState();

  const [activeTab, setActiveTab] = useState<AdminTabId>("system");
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setFeedbackMessage(message);
  }, []);

  const handleExportConfig = useCallback(() => {
    const blob = new Blob([JSON.stringify(state, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "acadiq-control-config.json";
    anchor.click();
    URL.revokeObjectURL(url);
    notify("Exported current configuration snapshot as JSON.");
  }, [state, notify]);

  const handleConfirmReset = useCallback(() => {
    resetState();
    setConfirmingReset(false);
    notify("Restored all settings to baseline defaults.");
  }, [resetState, notify]);

  const handleSyncAndValidateAll = useCallback(() => {
    runValidationSweep();
    notify("Completed 5-level validation sweep and synced all 7 connectors.");
  }, [runValidationSweep, notify]);

  const handleUpdateProfile = useCallback(
    (patch: {
      institutionName?: string;
      briefLabel?: string;
      reportingCycle?: string;
      dataLayerStatus?: string;
    }) => {
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            ...patch,
          },
        }),
        {
          action: "Updated institutional profile or cycle",
          target: "System & Cycle",
        },
      );
    },
    [commitState],
  );

  const handleToggleAutoDerive = useCallback(
    (enabled: boolean) => {
      commitState(
        (prev) => ({ ...prev, autoDeriveKpis: enabled }),
        {
          action: enabled
            ? "Enabled automatic KPI derivation"
            : "Switched KPIs to manual override",
          target: "Executive KPIs",
        },
      );
    },
    [commitState],
  );

  const handleSyncConnector = useCallback(
    (connectorId: string) => {
      syncConnector(connectorId);
      notify("Synced connector and updated institutional timestamp.");
    },
    [syncConnector, notify],
  );

  const handleToggleConnectorAutoSync = useCallback(
    (connectorId: string, autoSync: boolean) => {
      commitState((prev) => ({
        ...prev,
        connectors: prev.connectors.map((c) =>
          c.id === connectorId ? { ...c, autoSync } : c,
        ),
      }));
    },
    [commitState],
  );

  const handleUpdateKpi = useCallback(
    (
      kpiId: string,
      patch: Parameters<
        Parameters<typeof KpisReadinessTab>[0]["onUpdateKpi"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            kpis: prev.overview.kpis.map((kpi) =>
              kpi.id === kpiId ? { ...kpi, ...patch } : kpi,
            ),
          },
        }),
        {
          action: "Edited executive KPI metric",
          target: kpiId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateFramework = useCallback(
    (
      frameworkId: string,
      patch: Parameters<
        Parameters<typeof KpisReadinessTab>[0]["onUpdateFramework"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            frameworkReadiness: prev.overview.frameworkReadiness.map((item) =>
              item.id === frameworkId
                ? {
                    ...item,
                    ...patch,
                    lastSyncedAt: new Date().toISOString(),
                  }
                : item,
            ),
          },
        }),
        {
          action: "Updated framework readiness posture",
          target: frameworkId.toUpperCase(),
        },
      );
    },
    [commitState],
  );

  const handleUpdateConfidenceCount = useCallback(
    (
      segmentId: Parameters<
        Parameters<typeof KpisReadinessTab>[0]["onUpdateConfidenceCount"]
      >[0],
      elementCount: number,
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            dataConfidenceMix: prev.overview.dataConfidenceMix.map((seg) =>
              seg.id === segmentId ? { ...seg, elementCount } : seg,
            ),
          },
        }),
        {
          action: "Updated data confidence element counts",
          target: segmentId,
        },
      );
    },
    [commitState],
  );

  const handleAddObservation = useCallback(
    (
      item: Parameters<
        Parameters<typeof ObservationsTab>[0]["onAddObservation"]
      >[0],
    ) => {
      const newObs = createNewObservation(item);
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            keyObservations: [newObs, ...prev.overview.keyObservations],
          },
        }),
        {
          action: "Published key observation",
          target: newObs.title,
        },
      );
      notify(`Added observation "${newObs.title}".`);
    },
    [commitState, notify],
  );

  const handleUpdateObservation = useCallback(
    (
      id: string,
      patch: Parameters<
        Parameters<typeof ObservationsTab>[0]["onUpdateObservation"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            keyObservations: prev.overview.keyObservations.map((obs) =>
              obs.id === id ? { ...obs, ...patch } : obs,
            ),
          },
        }),
        {
          action: "Updated key observation",
          target: id,
        },
      );
    },
    [commitState],
  );

  const handleDeleteObservation = useCallback(
    (id: string) => {
      commitState(
        (prev) => ({
          ...prev,
          overview: {
            ...prev.overview,
            keyObservations: prev.overview.keyObservations.filter(
              (obs) => obs.id !== id,
            ),
          },
        }),
        {
          action: "Resolved/removed observation",
          target: id,
        },
      );
    },
    [commitState],
  );

  const handleUpdateModule = useCallback(
    (
      moduleId: number,
      patch: Parameters<
        Parameters<typeof ModulesOwnersTab>[0]["onUpdateModule"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          modules: prev.modules.map((mod) =>
            mod.id === moduleId ? { ...mod, ...patch } : mod,
          ),
        }),
        {
          action: "Updated module workspace configuration",
          target: `Module ${String(moduleId).padStart(2, "0")}`,
        },
      );
    },
    [commitState],
  );

  const handleUpdateDomainOwner = useCallback(
    (
      ownerId: string,
      patch: Parameters<
        Parameters<typeof ModulesOwnersTab>[0]["onUpdateDomainOwner"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          domainOwners: prev.domainOwners.map((owner) =>
            owner.id === ownerId ? { ...owner, ...patch } : owner,
          ),
        }),
        {
          action: "Updated domain owner assignment",
          target: ownerId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateGate = useCallback(
    (
      level: number,
      patch: Parameters<
        Parameters<typeof ValidationGatesTab>[0]["onUpdateGate"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          validationGates: prev.validationGates.map((gate) =>
            gate.level === level ? { ...gate, ...patch } : gate,
          ),
        }),
        {
          action: "Updated validation gate rule",
          target: `Level ${level}`,
        },
      );
    },
    [commitState],
  );

  const handleRunSweep = useCallback(() => {
    runValidationSweep();
    notify("Executed 5-level validation sweep across active gates.");
  }, [runValidationSweep, notify]);

  const handleUpdateCriterion = useCallback(
    (
      criterionId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateCriterion"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          accreditation: {
            ...prev.accreditation,
            criteria: prev.accreditation.criteria.map((c) =>
              c.id === criterionId ? { ...c, ...patch } : c,
            ),
          },
        }),
        {
          action: "Updated NAAC criterion metrics",
          target: criterionId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateGapAlert = useCallback(
    (
      alertId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateGapAlert"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          accreditation: {
            ...prev.accreditation,
            gapAlerts: prev.accreditation.gapAlerts.map((a) =>
              a.id === alertId ? { ...a, ...patch } : a,
            ),
          },
        }),
        {
          action: "Updated accreditation gap alert",
          target: alertId,
        },
      );
    },
    [commitState],
  );

  const handleAddGapAlert = useCallback(
    (
      alert: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onAddGapAlert"]
      >[0],
    ) => {
      const id = `gap-${Date.now().toString(36)}`;
      commitState(
        (prev) => ({
          ...prev,
          accreditation: {
            ...prev.accreditation,
            gapAlerts: [{ id, ...alert }, ...prev.accreditation.gapAlerts],
          },
        }),
        {
          action: "Added accreditation gap alert",
          target: alert.tag,
        },
      );
    },
    [commitState],
  );

  const handleDeleteGapAlert = useCallback(
    (alertId: string) => {
      commitState(
        (prev) => ({
          ...prev,
          accreditation: {
            ...prev.accreditation,
            gapAlerts: prev.accreditation.gapAlerts.filter(
              (a) => a.id !== alertId,
            ),
          },
        }),
        {
          action: "Removed accreditation gap alert",
          target: alertId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateSubmission = useCallback(
    (
      submissionId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateSubmission"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          accreditation: {
            ...prev.accreditation,
            upcomingSubmissions: prev.accreditation.upcomingSubmissions.map(
              (s) => (s.id === submissionId ? { ...s, ...patch } : s),
            ),
          },
        }),
        {
          action: "Updated upcoming submission status",
          target: submissionId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateNirfPillar = useCallback(
    (
      pillarId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateNirfPillar"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          ranking: {
            ...prev.ranking,
            pillars: prev.ranking.pillars.map((p) =>
              p.id === pillarId ? { ...p, ...patch } : p,
            ),
          },
        }),
        {
          action: "Updated NIRF pillar readiness or weight",
          target: pillarId.toUpperCase(),
        },
      );
    },
    [commitState],
  );

  const handleUpdateRankingInsight = useCallback(
    (
      insightId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateRankingInsight"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          ranking: {
            ...prev.ranking,
            insights: prev.ranking.insights.map((i) =>
              i.id === insightId ? { ...i, ...patch } : i,
            ),
          },
        }),
        {
          action: "Updated ranking insight",
          target: insightId,
        },
      );
    },
    [commitState],
  );

  const handleAddRankingInsight = useCallback(
    (
      insight: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onAddRankingInsight"]
      >[0],
    ) => {
      const id = `insight-${Date.now().toString(36)}`;
      commitState(
        (prev) => ({
          ...prev,
          ranking: {
            ...prev.ranking,
            insights: [{ id, ...insight }, ...prev.ranking.insights],
          },
        }),
        {
          action: "Added ranking insight",
          target: id,
        },
      );
    },
    [commitState],
  );

  const handleDeleteRankingInsight = useCallback(
    (insightId: string) => {
      commitState(
        (prev) => ({
          ...prev,
          ranking: {
            ...prev.ranking,
            insights: prev.ranking.insights.filter((i) => i.id !== insightId),
          },
        }),
        {
          action: "Removed ranking insight",
          target: insightId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateEsgPillar = useCallback(
    (
      pillarId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateEsgPillar"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          esg: {
            ...prev.esg,
            pillars: prev.esg.pillars.map((p) =>
              p.id === pillarId ? { ...p, ...patch } : p,
            ),
          },
        }),
        {
          action: "Updated ESG pillar readiness",
          target: pillarId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateSustainabilityNote = useCallback(
    (
      noteId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateSustainabilityNote"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          esg: {
            ...prev.esg,
            notes: prev.esg.notes.map((n) =>
              n.id === noteId ? { ...n, ...patch } : n,
            ),
          },
        }),
        {
          action: "Updated ESG sustainability note",
          target: noteId,
        },
      );
    },
    [commitState],
  );

  const handleAddSustainabilityNote = useCallback(
    (
      note: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onAddSustainabilityNote"]
      >[0],
    ) => {
      const id = `esg-note-${Date.now().toString(36)}`;
      commitState(
        (prev) => ({
          ...prev,
          esg: {
            ...prev.esg,
            notes: [{ id, ...note }, ...prev.esg.notes],
          },
        }),
        {
          action: "Added ESG sustainability note",
          target: id,
        },
      );
    },
    [commitState],
  );

  const handleDeleteSustainabilityNote = useCallback(
    (noteId: string) => {
      commitState(
        (prev) => ({
          ...prev,
          esg: {
            ...prev.esg,
            notes: prev.esg.notes.filter((n) => n.id !== noteId),
          },
        }),
        {
          action: "Removed ESG sustainability note",
          target: noteId,
        },
      );
    },
    [commitState],
  );

  const handleUpdateSdgCoverage = useCallback(
    (
      sdgId: string,
      patch: Parameters<
        Parameters<typeof ModulesDataTab>[0]["onUpdateSdgCoverage"]
      >[1],
    ) => {
      commitState(
        (prev) => ({
          ...prev,
          esg: {
            ...prev.esg,
            sdgCoverage: prev.esg.sdgCoverage.map((row) =>
              row.id === sdgId ? { ...row, ...patch } : row,
            ),
          },
        }),
        {
          action: "Updated SDG coverage status",
          target: sdgId.toUpperCase(),
        },
      );
    },
    [commitState],
  );

  const overallReadinessKpi = useMemo(
    () => state.overview.kpis.find((k) => k.id === "overall-readiness"),
    [state.overview.kpis],
  );
  const openGapsKpi = useMemo(
    () => state.overview.kpis.find((k) => k.id === "open-gaps"),
    [state.overview.kpis],
  );
  const liveModulesCount = useMemo(
    () => state.modules.filter((m) => m.status === "live").length,
    [state.modules],
  );
  const activeGatesCount = useMemo(
    () => state.validationGates.filter((g) => g.enabled).length,
    [state.validationGates],
  );

  const isCheckingAuth =
    Boolean(apiBaseUrl) &&
    (authLoading || (Boolean(user) && roleCheck?.userId !== user?.id));

  const isForbidden =
    (user !== null &&
      Boolean(apiBaseUrl) &&
      roleCheck !== null &&
      roleCheck.userId === user.id &&
      roleCheck.forbidden) ||
    Boolean(syncError?.toLowerCase().includes("admin role required"));

  if (isCheckingAuth) {
    return (
      <Card accentColor="primary" className="p-6">
        <div className="flex items-center gap-3 text-sm font-medium text-[#011F7B]">
          <ShieldCheck className="h-5 w-5 text-[#154CB3]" aria-hidden="true" />
          <span>Verifying Apex Admin authorization...</span>
        </div>
      </Card>
    );
  }

  if (isForbidden) {
    return (
      <Card accentColor="primary" className="p-6 sm:p-8 max-w-2xl">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-700"
          >
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div className="space-y-3">
            <div className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-red-700">
              HTTP 403 &middot; Restricted Console
            </div>
            <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
              403 Apex Admin Access Required
            </h2>
            <p className="text-sm text-[#64748B] leading-relaxed">
              {roleCheck?.reason ??
                "You do not have Apex Admin privileges to modify institutional governance controls, validation gates, or module rollout settings."}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                Back to Institutional Overview
              </Link>
            </div>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Top Command Bar */}
      <div className="rounded-xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${
              hasPersistedOverrides
                ? "border-[#FFBA09]/65 bg-[#FFBA09]/18 text-[#0F172A]"
                : "border-[#E2E8F0] bg-[#F8FAFC] text-[#011F7B]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                hasPersistedOverrides ? "bg-[#FFBA09]" : "bg-[#154CB3]"
              }`}
              aria-hidden="true"
            />
            {hasPersistedOverrides
              ? "Live Overrides Active (Synced)"
              : "Baseline Snapshot"}
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold ${SYNC_STATUS_BADGE[syncStatus].classes}`}
            title={syncError ?? undefined}
          >
            {SYNC_STATUS_BADGE[syncStatus].label}
          </span>

          <span className="text-[#64748B]">
            Updates sync across the{" "}
            <Link
              href="/dashboard"
              className="font-semibold text-[#154CB3] underline underline-offset-2 hover:text-[#011F7B]"
            >
              Institutional Overview
            </Link>{" "}
            and active module workspaces.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!confirmingReset ? (
            <button
              type="button"
              onClick={() => setConfirmingReset(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#64748B] transition-colors hover:border-[#0F172A]/30 hover:text-[#0F172A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset to Baseline
            </button>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#FFBA09]/70 bg-[#FFBA09]/15 px-2.5 py-1">
              <span className="text-xs font-semibold text-[#0F172A]">
                Restore defaults?
              </span>
              <button
                type="button"
                onClick={handleConfirmReset}
                className="rounded bg-[#011F7B] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#154CB3]"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmingReset(false)}
                className="rounded px-2 py-0.5 text-[11px] font-medium text-[#64748B] hover:text-[#0F172A]"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleExportConfig}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export JSON
          </button>

          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#011F7B] bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
          >
            View Live Overview
            <ArrowRight className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
          </Link>

          <button
            type="button"
            onClick={handleSyncAndValidateAll}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFBA09] px-3.5 py-1.5 text-xs font-bold text-[#011F7B] shadow-xs transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#011F7B]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync &amp; Validate All
          </button>
        </div>
      </div>

      {syncError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
        >
          <span>{syncError}</span>
          <Link
            href="/login"
            className="shrink-0 font-semibold underline underline-offset-2 hover:text-red-800"
          >
            Check Session
          </Link>
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-[#154CB3]/25 bg-[#154CB3]/8 px-4 py-2.5 text-xs font-medium text-[#011F7B]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#154CB3]" aria-hidden="true" />
            {feedbackMessage}
          </span>
          <button
            type="button"
            onClick={() => setFeedbackMessage(null)}
            className="text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Live Posture Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            Readiness Index
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#011F7B] tabular-nums">
            {overallReadinessKpi?.value ?? 82}{" "}
            <span className="text-xs font-medium text-[#64748B]">/ 100</span>
          </div>
        </div>

        <div className="rounded-xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            Open Compliance Gaps
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
            {openGapsKpi?.value ?? 17}
          </div>
        </div>

        <div className="rounded-xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            Modules Live
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#154CB3] tabular-nums">
            {liveModulesCount}{" "}
            <span className="text-xs font-medium text-[#64748B]">
              / {state.modules.length}
            </span>
          </div>
        </div>

        <div className="rounded-xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            Active Validation Gates
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
            {activeGatesCount}{" "}
            <span className="text-xs font-medium text-[#64748B]">
              / {state.validationGates.length} levels
            </span>
          </div>
        </div>
      </div>

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="Admin control sections"
        className="flex flex-wrap items-center gap-2 rounded-xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] p-2"
      >
        {ADMIN_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          const TabIcon = tab.Icon;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                isActive
                  ? "bg-[#011F7B] text-white shadow-xs"
                  : "text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#011F7B]"
              }`}
            >
              <TabIcon
                className={`h-4 w-4 ${isActive ? "text-[#FFBA09]" : "text-[#154CB3]"}`}
                aria-hidden="true"
              />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active Tab Panel */}
      <div role="tabpanel" aria-label={ADMIN_TAB_LABELS[activeTab]}>
        {activeTab === "system" && (
          <SystemCycleTab
            state={state}
            onUpdateProfile={handleUpdateProfile}
            onToggleAutoDerive={handleToggleAutoDerive}
            onSyncConnector={handleSyncConnector}
            onToggleConnectorAutoSync={handleToggleConnectorAutoSync}
          />
        )}

        {activeTab === "kpis" && (
          <KpisReadinessTab
            state={state}
            onUpdateKpi={handleUpdateKpi}
            onUpdateFramework={handleUpdateFramework}
            onUpdateConfidenceCount={handleUpdateConfidenceCount}
          />
        )}

        {activeTab === "observations" && (
          <ObservationsTab
            observations={state.overview.keyObservations}
            onAddObservation={handleAddObservation}
            onUpdateObservation={handleUpdateObservation}
            onDeleteObservation={handleDeleteObservation}
          />
        )}

        {activeTab === "modules" && (
          <ModulesOwnersTab
            modules={state.modules}
            domainOwners={state.domainOwners}
            onUpdateModule={handleUpdateModule}
            onUpdateDomainOwner={handleUpdateDomainOwner}
          />
        )}

        {activeTab === "modules-data" && (
          <ModulesDataTab
            accreditation={state.accreditation}
            ranking={state.ranking}
            esg={state.esg}
            onUpdateCriterion={handleUpdateCriterion}
            onUpdateGapAlert={handleUpdateGapAlert}
            onAddGapAlert={handleAddGapAlert}
            onDeleteGapAlert={handleDeleteGapAlert}
            onUpdateSubmission={handleUpdateSubmission}
            onUpdateNirfPillar={handleUpdateNirfPillar}
            onUpdateRankingInsight={handleUpdateRankingInsight}
            onAddRankingInsight={handleAddRankingInsight}
            onDeleteRankingInsight={handleDeleteRankingInsight}
            onUpdateEsgPillar={handleUpdateEsgPillar}
            onUpdateSustainabilityNote={handleUpdateSustainabilityNote}
            onAddSustainabilityNote={handleAddSustainabilityNote}
            onDeleteSustainabilityNote={handleDeleteSustainabilityNote}
            onUpdateSdgCoverage={handleUpdateSdgCoverage}
          />
        )}

        {activeTab === "validation" && (
          <ValidationGatesTab
            gates={state.validationGates}
            onUpdateGate={handleUpdateGate}
            onRunSweep={handleRunSweep}
          />
        )}

        {activeTab === "users" && <UsersTab currentUserId={roleCheck?.userId} />}
      </div>
    </div>
  );
}

export default AdminControlCenterView;
