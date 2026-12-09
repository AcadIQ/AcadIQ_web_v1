"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BellRing,
  Building2,
  CheckCircle2,
  Download,
  Gauge,
  Layers,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import {
  createNewObservation,
  useAcadIQControlState,
} from "@/lib/admin/controlStore";
import { SystemCycleTab } from "./SystemCycleTab";
import { KpisReadinessTab } from "./KpisReadinessTab";
import { ObservationsTab } from "./ObservationsTab";
import { ModulesOwnersTab } from "./ModulesOwnersTab";
import { ValidationGatesTab } from "./ValidationGatesTab";

type AdminTabId =
  | "system"
  | "kpis"
  | "observations"
  | "modules"
  | "validation";

const ADMIN_TABS: {
  id: AdminTabId;
  label: string;
  Icon: typeof Building2;
}[] = [
  { id: "system", label: "System & Cycle", Icon: Building2 },
  { id: "kpis", label: "KPIs & Readiness", Icon: Gauge },
  { id: "observations", label: "Observations", Icon: BellRing },
  { id: "modules", label: "Modules & Owners", Icon: Layers },
  { id: "validation", label: "5-Level Validation", Icon: ShieldCheck },
];

/**
 * Full-platform administration workspace controlling institutional settings,
 * overview metrics, framework readiness, observations, modules, owners, and
 * 5-level validation gates with live browser persistence.
 */
export function AdminControlCenterView() {
  const {
    state,
    hasPersistedOverrides,
    commitState,
    resetState,
    runValidationSweep,
    syncConnector,
  } = useAcadIQControlState();

  const [activeTab, setActiveTab] = useState<AdminTabId>("system");
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const notify = (message: string) => {
    setFeedbackMessage(message);
  };

  const handleExportConfig = () => {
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
  };

  const overallReadinessKpi = state.overview.kpis.find(
    (k) => k.id === "overall-readiness",
  );
  const openGapsKpi = state.overview.kpis.find((k) => k.id === "open-gaps");
  const liveModulesCount = state.modules.filter(
    (m) => m.status === "live",
  ).length;
  const activeGatesCount = state.validationGates.filter((g) => g.enabled).length;

  return (
    <div className="flex flex-col gap-6">
      {/* Top Command Bar */}
      <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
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

          <span className="text-[#64748B]">
            Changes immediately update{" "}
            <Link
              href="/dashboard"
              className="font-semibold text-[#154CB3] underline underline-offset-2 hover:text-[#011F7B]"
            >
              /dashboard
            </Link>{" "}
            and all module pages in this browser.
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
                onClick={() => {
                  resetState();
                  setConfirmingReset(false);
                  notify("Restored all settings to baseline defaults.");
                }}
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
            onClick={() => {
              runValidationSweep();
              notify("Completed 5-level validation sweep and synced all 7 connectors.");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFBA09] px-3.5 py-1.5 text-xs font-bold text-[#011F7B] shadow-xs transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#011F7B]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync &amp; Validate All
          </button>
        </div>
      </div>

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
        <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            Readiness Index
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#011F7B] tabular-nums">
            {overallReadinessKpi?.value ?? 82}{" "}
            <span className="text-xs font-medium text-[#64748B]">/ 100</span>
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            Open Compliance Gaps
          </div>
          <div className="mt-1 font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
            {openGapsKpi?.value ?? 17}
          </div>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5">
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

        <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5">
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
        className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-2"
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
      <div role="tabpanel" aria-label={ADMIN_TABS.find((t) => t.id === activeTab)?.label}>
        {activeTab === "system" && (
          <SystemCycleTab
            state={state}
            onUpdateProfile={(patch) =>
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
              )
            }
            onToggleAutoDerive={(enabled) =>
              commitState(
                (prev) => ({ ...prev, autoDeriveKpis: enabled }),
                {
                  action: enabled
                    ? "Enabled automatic KPI derivation"
                    : "Switched KPIs to manual override",
                  target: "Executive KPIs",
                },
              )
            }
            onSyncConnector={(connectorId) => {
              syncConnector(connectorId);
              notify("Synced connector and updated institutional timestamp.");
            }}
            onToggleConnectorAutoSync={(connectorId, autoSync) =>
              commitState((prev) => ({
                ...prev,
                connectors: prev.connectors.map((c) =>
                  c.id === connectorId ? { ...c, autoSync } : c,
                ),
              }))
            }
          />
        )}

        {activeTab === "kpis" && (
          <KpisReadinessTab
            state={state}
            onUpdateKpi={(kpiId, patch) =>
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
              )
            }
            onUpdateFramework={(frameworkId, patch) =>
              commitState(
                (prev) => ({
                  ...prev,
                  overview: {
                    ...prev.overview,
                    frameworkReadiness: prev.overview.frameworkReadiness.map(
                      (item) =>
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
              )
            }
            onUpdateConfidenceCount={(segmentId, elementCount) =>
              commitState(
                (prev) => ({
                  ...prev,
                  overview: {
                    ...prev.overview,
                    dataConfidenceMix: prev.overview.dataConfidenceMix.map(
                      (seg) =>
                        seg.id === segmentId ? { ...seg, elementCount } : seg,
                    ),
                  },
                }),
                {
                  action: "Updated data confidence element counts",
                  target: segmentId,
                },
              )
            }
          />
        )}

        {activeTab === "observations" && (
          <ObservationsTab
            observations={state.overview.keyObservations}
            onAddObservation={(item) => {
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
            }}
            onUpdateObservation={(id, patch) =>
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
              )
            }
            onDeleteObservation={(id) =>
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
              )
            }
          />
        )}

        {activeTab === "modules" && (
          <ModulesOwnersTab
            modules={state.modules}
            domainOwners={state.domainOwners}
            onUpdateModule={(moduleId, patch) =>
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
              )
            }
            onUpdateDomainOwner={(ownerId, patch) =>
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
              )
            }
          />
        )}

        {activeTab === "validation" && (
          <ValidationGatesTab
            gates={state.validationGates}
            onUpdateGate={(level, patch) =>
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
              )
            }
            onRunSweep={() => {
              runValidationSweep();
              notify("Executed 5-level validation sweep across active gates.");
            }}
          />
        )}
      </div>
    </div>
  );
}

export default AdminControlCenterView;
