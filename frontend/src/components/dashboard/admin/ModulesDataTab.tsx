"use client";

import { memo, useMemo, useState } from "react";
import {
  AlertTriangle,
  Award,
  CalendarClock,
  Leaf,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type {
  AccreditationControlSlice,
  AccreditationGapAlert,
  EsgControlSlice,
  EsgPillarItem,
  NaacCriterionItem,
  NirfPillarItem,
  RankingControlSlice,
  RankingInsightItem,
  SdgCoverageRow,
  SustainabilityNoteItem,
  UpcomingSubmissionItem,
} from "@/lib/admin/controlStore";
import type { ObservationSeverity, ReadinessStatus } from "@/types/institutional";

type ModuleDataSubTab = "accreditation" | "ranking" | "esg";

export interface ModulesDataTabProps {
  accreditation: AccreditationControlSlice;
  ranking: RankingControlSlice;
  esg: EsgControlSlice;
  onUpdateCriterion: (
    criterionId: string,
    patch: Partial<Pick<NaacCriterionItem, "scorePct" | "pendingDocs">>,
  ) => void;
  onUpdateGapAlert: (
    alertId: string,
    patch: Partial<Pick<AccreditationGapAlert, "severity" | "message" | "tag">>,
  ) => void;
  onAddGapAlert: (alert: Omit<AccreditationGapAlert, "id">) => void;
  onDeleteGapAlert: (alertId: string) => void;
  onUpdateSubmission: (
    submissionId: string,
    patch: Partial<Pick<UpcomingSubmissionItem, "status" | "statusLabel" | "due">>,
  ) => void;
  onUpdateNirfPillar: (
    pillarId: string,
    patch: Partial<Pick<NirfPillarItem, "readinessPct" | "weightPct">>,
  ) => void;
  onUpdateRankingInsight: (
    insightId: string,
    patch: Partial<Pick<RankingInsightItem, "severity" | "message">>,
  ) => void;
  onAddRankingInsight: (insight: Omit<RankingInsightItem, "id">) => void;
  onDeleteRankingInsight: (insightId: string) => void;
  onUpdateEsgPillar: (
    pillarId: string,
    patch: Partial<Pick<EsgPillarItem, "scorePct">>,
  ) => void;
  onUpdateSustainabilityNote: (
    noteId: string,
    patch: Partial<Pick<SustainabilityNoteItem, "severity" | "message">>,
  ) => void;
  onAddSustainabilityNote: (note: Omit<SustainabilityNoteItem, "id">) => void;
  onDeleteSustainabilityNote: (noteId: string) => void;
  onUpdateSdgCoverage: (
    sdgId: string,
    patch: Partial<Pick<SdgCoverageRow, "status" | "statusLabel">>,
  ) => void;
}

const SUB_TABS: {
  id: ModuleDataSubTab;
  label: string;
  Icon: typeof Award;
}[] = [
  { id: "accreditation", label: "02 Accreditation", Icon: Award },
  { id: "ranking", label: "03 Ranking", Icon: TrendingUp },
  { id: "esg", label: "04 ESG", Icon: Leaf },
];

const SEVERITY_OPTIONS: { value: ObservationSeverity; label: string }[] = [
  { value: "critical", label: "Critical" },
  { value: "warning", label: "Warning" },
  { value: "positive", label: "Positive" },
];

const READINESS_STATUS_OPTIONS: { value: ReadinessStatus; label: string }[] = [
  { value: "on_track", label: "On Track" },
  { value: "watch", label: "Watch" },
  { value: "at_risk", label: "At Risk" },
];

const SEVERITY_DOT: Record<ObservationSeverity, string> = {
  critical: "bg-red-600",
  warning: "bg-[#FFBA09]",
  positive: "bg-[#154CB3]",
};

const CLAY_PILL_CLASSES =
  "inline-flex items-center gap-1.5 rounded-full border border-white/80 bg-[#F8FAFC] px-3 py-1 text-[11px] font-semibold text-[#011F7B] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function clampNonNegativeInt(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

/**
 * Live editor for Modules 02 (Accreditation), 03 (Ranking), and 04 (ESG)
 * institutional datasets, criteria scores, pillar weights, alerts, and SDG coverage.
 */
export const ModulesDataTab = memo(function ModulesDataTab({
  accreditation,
  ranking,
  esg,
  onUpdateCriterion,
  onUpdateGapAlert,
  onAddGapAlert,
  onDeleteGapAlert,
  onUpdateSubmission,
  onUpdateNirfPillar,
  onUpdateRankingInsight,
  onAddRankingInsight,
  onDeleteRankingInsight,
  onUpdateEsgPillar,
  onUpdateSustainabilityNote,
  onAddSustainabilityNote,
  onDeleteSustainabilityNote,
  onUpdateSdgCoverage,
}: ModulesDataTabProps) {
  const [activeSubTab, setActiveSubTab] =
    useState<ModuleDataSubTab>("accreditation");

  // New Gap Alert form state
  const [newGapSeverity, setNewGapSeverity] =
    useState<ObservationSeverity>("warning");
  const [newGapTag, setNewGapTag] = useState("");
  const [newGapMessage, setNewGapMessage] = useState("");

  // New Ranking Insight form state
  const [newInsightSeverity, setNewInsightSeverity] =
    useState<ObservationSeverity>("warning");
  const [newInsightMessage, setNewInsightMessage] = useState("");

  // New Sustainability Note form state
  const [newNoteSeverity, setNewNoteSeverity] =
    useState<ObservationSeverity>("warning");
  const [newNoteMessage, setNewNoteMessage] = useState("");

  const totalPendingDocs = useMemo(
    () =>
      accreditation.criteria.reduce(
        (sum, item) => sum + Math.max(0, item.pendingDocs),
        0,
      ),
    [accreditation.criteria],
  );

  const totalNirfWeight = useMemo(
    () =>
      ranking.pillars.reduce(
        (sum, item) => sum + Math.max(0, item.weightPct),
        0,
      ),
    [ranking.pillars],
  );

  const nirfCompositePreview = useMemo(() => {
    if (totalNirfWeight <= 0) return "0.0";
    const weighted = ranking.pillars.reduce(
      (sum, item) => sum + Math.max(0, item.weightPct) * item.readinessPct,
      0,
    );
    return (weighted / totalNirfWeight).toFixed(1);
  }, [ranking.pillars, totalNirfWeight]);

  const esgAverageScore = useMemo(() => {
    if (esg.pillars.length === 0) return 0;
    const sum = esg.pillars.reduce((acc, p) => acc + p.scorePct, 0);
    return Math.round(sum / esg.pillars.length);
  }, [esg.pillars]);

  const handleCreateGapAlert = (e: React.FormEvent) => {
    e.preventDefault();
    const message = newGapMessage.trim();
    if (!message) return;
    onAddGapAlert({
      severity: newGapSeverity,
      tag: newGapTag.trim() || "IQAC",
      message,
    });
    setNewGapTag("");
    setNewGapMessage("");
  };

  const handleCreateInsight = (e: React.FormEvent) => {
    e.preventDefault();
    const message = newInsightMessage.trim();
    if (!message) return;
    onAddRankingInsight({
      severity: newInsightSeverity,
      message,
    });
    setNewInsightMessage("");
  };

  const handleCreateSustainabilityNote = (e: React.FormEvent) => {
    e.preventDefault();
    const message = newNoteMessage.trim();
    if (!message) return;
    onAddSustainabilityNote({
      severity: newNoteSeverity,
      message,
    });
    setNewNoteMessage("");
  };

  return (
    <div className="space-y-6">
      {/* Sub-tab Switcher (Glassmorphic Surface + Claymorphic Active Pill) */}
      <div
        role="tablist"
        aria-label="Modules 02 to 04 sections"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] p-2.5"
      >
        <div className="flex flex-wrap items-center gap-2">
          {SUB_TABS.map((tab) => {
            const isActive = activeSubTab === tab.id;
            const SubIcon = tab.Icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveSubTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs sm:text-sm font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                  isActive
                    ? "bg-[#011F7B] text-white shadow-[0_6px_14px_rgba(1,31,123,0.22),inset_0_1px_2px_rgba(255,255,255,0.28)]"
                    : "text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#011F7B]"
                }`}
              >
                <SubIcon
                  className={`h-4 w-4 ${isActive ? "text-[#FFBA09]" : "text-[#154CB3]"}`}
                  aria-hidden="true"
                />
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className={CLAY_PILL_CLASSES}>
          Live Module Workspace Sync
        </span>
      </div>

      {/* 02 Accreditation */}
      {activeSubTab === "accreditation" && (
        <div
          role="tabpanel"
          aria-label="02 Accreditation"
          className="space-y-6"
        >
          <Card accentColor="primary">
            <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  NAAC Criteria (C1–C7)
                </h2>
                <p className="text-xs text-[#64748B]">
                  Adjust criterion readiness percentages and pending evidence counts. Status auto-derives (&ge;80% On Track, 65–79% Watch, &lt;65% At Risk).
                </p>
              </div>
              <span className={CLAY_PILL_CLASSES}>
                {accreditation.criteria.length} criteria &middot; {totalPendingDocs} pending docs
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-5">
              {accreditation.criteria.map((criterion) => (
                <div
                  key={criterion.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center rounded-md bg-[#011F7B] px-2 py-0.5 font-mono text-[11px] font-bold text-[#FFBA09]">
                          {criterion.code}
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A]">
                          {criterion.name}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        {criterion.owningUnit} &middot; {criterion.metricsCount} metrics
                      </p>
                    </div>
                    <StatusBadge status={criterion.status} />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor={`naac-score-${criterion.id}`}
                        className="font-medium text-[#64748B]"
                      >
                        Readiness Score (%)
                      </label>
                      <span className="font-mono font-bold text-[#011F7B] tabular-nums">
                        {criterion.scorePct}%
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        id={`naac-score-${criterion.id}`}
                        type="range"
                        min={0}
                        max={100}
                        value={criterion.scorePct}
                        aria-label={`${criterion.code} score percentage`}
                        onChange={(e) =>
                          onUpdateCriterion(criterion.id, {
                            scorePct: clampPct(Number(e.target.value)),
                          })
                        }
                        className="w-full accent-[#154CB3] cursor-pointer"
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={criterion.scorePct}
                        aria-label={`${criterion.code} score input`}
                        onChange={(e) =>
                          onUpdateCriterion(criterion.id, {
                            scorePct: clampPct(Number(e.target.value)),
                          })
                        }
                        className="w-16 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-right font-mono text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#E2E8F0]/70">
                    <label
                      htmlFor={`naac-pending-${criterion.id}`}
                      className="text-xs font-medium text-[#64748B]"
                    >
                      Pending Evidence Docs
                    </label>
                    <input
                      id={`naac-pending-${criterion.id}`}
                      type="number"
                      min={0}
                      value={criterion.pendingDocs}
                      aria-label={`${criterion.code} pending evidence count`}
                      onChange={(e) =>
                        onUpdateCriterion(criterion.id, {
                          pendingDocs: clampNonNegativeInt(
                            Number(e.target.value),
                          ),
                        })
                      }
                      className="w-24 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-right font-mono text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Gap Alerts */}
            <Card accentColor="gold">
              <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className="h-4 w-4 text-[#FFBA09]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    Gap Alerts
                  </h3>
                </div>
                <span className={CLAY_PILL_CLASSES}>
                  {accreditation.gapAlerts.length} active
                </span>
              </div>

              <div className="p-5 space-y-3">
                {accreditation.gapAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${SEVERITY_DOT[alert.severity]}`}
                          aria-hidden="true"
                        />
                        <select
                          aria-label={`Severity for ${alert.tag}`}
                          value={alert.severity}
                          onChange={(e) =>
                            onUpdateGapAlert(alert.id, {
                              severity: e.target.value as ObservationSeverity,
                            })
                          }
                          className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-xs font-semibold text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        >
                          {SEVERITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          aria-label={`Tag for ${alert.id}`}
                          value={alert.tag}
                          onChange={(e) =>
                            onUpdateGapAlert(alert.id, { tag: e.target.value })
                          }
                          className="w-28 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#011F7B] focus:border-[#154CB3] focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => onDeleteGapAlert(alert.id)}
                        aria-label={`Delete gap alert ${alert.tag}`}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#64748B] hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    </div>

                    <textarea
                      rows={2}
                      aria-label={`Message for ${alert.tag}`}
                      value={alert.message}
                      onChange={(e) =>
                        onUpdateGapAlert(alert.id, { message: e.target.value })
                      }
                      className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                    />
                  </div>
                ))}

                <form
                  onSubmit={handleCreateGapAlert}
                  className="rounded-xl border border-dashed border-[#154CB3]/30 bg-[#FFFFFF]/80 p-3 space-y-2.5"
                >
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#011F7B]">
                    Add Gap Alert
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label="New gap alert severity"
                      value={newGapSeverity}
                      onChange={(e) =>
                        setNewGapSeverity(e.target.value as ObservationSeverity)
                      }
                      className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                    >
                      {SEVERITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      placeholder="Tag (e.g. Criterion 3)"
                      aria-label="New gap alert tag"
                      value={newGapTag}
                      onChange={(e) => setNewGapTag(e.target.value)}
                      className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder="Describe compliance gap or milestone..."
                      aria-label="New gap alert message"
                      value={newGapMessage}
                      onChange={(e) => setNewGapMessage(e.target.value)}
                      className="flex-1 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#154CB3]"
                    >
                      <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                      Add
                    </button>
                  </div>
                </form>
              </div>
            </Card>

            {/* Upcoming Submissions */}
            <Card accentColor="blue">
              <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CalendarClock
                    className="h-4 w-4 text-[#154CB3]"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    Upcoming Submissions
                  </h3>
                </div>
                <span className={CLAY_PILL_CLASSES}>
                  {accreditation.upcomingSubmissions.length} scheduled
                </span>
              </div>

              <div className="p-5 space-y-3">
                {accreditation.upcomingSubmissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#0F172A]">
                        {sub.framework}
                      </span>
                      <StatusBadge
                        status={sub.status}
                        label={sub.statusLabel}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label
                          htmlFor={`sub-status-${sub.id}`}
                          className="block text-[11px] font-medium text-[#64748B]"
                        >
                          Status Tone
                        </label>
                        <select
                          id={`sub-status-${sub.id}`}
                          value={sub.status}
                          onChange={(e) =>
                            onUpdateSubmission(sub.id, {
                              status: e.target.value as ReadinessStatus,
                            })
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        >
                          {READINESS_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor={`sub-label-${sub.id}`}
                          className="block text-[11px] font-medium text-[#64748B]"
                        >
                          Badge Label
                        </label>
                        <input
                          id={`sub-label-${sub.id}`}
                          type="text"
                          value={sub.statusLabel}
                          onChange={(e) =>
                            onUpdateSubmission(sub.id, {
                              statusLabel: e.target.value,
                            })
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`sub-due-${sub.id}`}
                          className="block text-[11px] font-medium text-[#64748B]"
                        >
                          Due Window
                        </label>
                        <input
                          id={`sub-due-${sub.id}`}
                          type="text"
                          value={sub.due}
                          onChange={(e) =>
                            onUpdateSubmission(sub.id, { due: e.target.value })
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 03 Ranking */}
      {activeSubTab === "ranking" && (
        <div role="tabpanel" aria-label="03 Ranking" className="space-y-6">
          <Card accentColor="primary">
            <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  NIRF Pillars (TLR, RP, GO, OI, PR)
                </h2>
                <p className="text-xs text-[#64748B]">
                  Edit pillar readiness percentages and framework weights. Composite score recalculates automatically.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={CLAY_PILL_CLASSES}>
                  Composite: {nirfCompositePreview}
                </span>
                <span
                  className={`inline-flex items-center rounded-full border px-3 py-1 text-[11px] font-semibold ${
                    totalNirfWeight === 100
                      ? "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]"
                      : "border-[#FFBA09]/65 bg-[#FFBA09]/20 text-[#0F172A]"
                  }`}
                >
                  Total Weight: {totalNirfWeight}%
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-5">
              {ranking.pillars.map((pillar) => (
                <div
                  key={pillar.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center rounded-md bg-[#011F7B] px-2 py-0.5 font-mono text-[11px] font-bold text-[#FFBA09]">
                          {pillar.code}
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A]">
                          {pillar.name}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        {pillar.owningUnit} &middot; {pillar.keyMetric}
                      </p>
                    </div>
                    <StatusBadge status={pillar.status} />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor={`nirf-readiness-${pillar.id}`}
                        className="font-medium text-[#64748B]"
                      >
                        Readiness (%)
                      </label>
                      <span className="font-mono font-bold text-[#011F7B] tabular-nums">
                        {pillar.readinessPct}%
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        id={`nirf-readiness-${pillar.id}`}
                        type="range"
                        min={0}
                        max={100}
                        value={pillar.readinessPct}
                        aria-label={`${pillar.code} readiness percentage`}
                        onChange={(e) =>
                          onUpdateNirfPillar(pillar.id, {
                            readinessPct: clampPct(Number(e.target.value)),
                          })
                        }
                        className="w-full accent-[#154CB3] cursor-pointer"
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={pillar.readinessPct}
                        aria-label={`${pillar.code} readiness input`}
                        onChange={(e) =>
                          onUpdateNirfPillar(pillar.id, {
                            readinessPct: clampPct(Number(e.target.value)),
                          })
                        }
                        className="w-16 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-right font-mono text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#E2E8F0]/70">
                    <label
                      htmlFor={`nirf-weight-${pillar.id}`}
                      className="text-xs font-medium text-[#64748B]"
                    >
                      Pillar Weight (%)
                    </label>
                    <input
                      id={`nirf-weight-${pillar.id}`}
                      type="number"
                      min={0}
                      max={100}
                      value={pillar.weightPct}
                      aria-label={`${pillar.code} weight percentage`}
                      onChange={(e) =>
                        onUpdateNirfPillar(pillar.id, {
                          weightPct: clampPct(Number(e.target.value)),
                        })
                      }
                      className="w-24 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-right font-mono text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Ranking Insights */}
          <Card accentColor="blue">
            <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles
                  className="h-4 w-4 text-[#154CB3]"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Ranking Insights
                </h3>
              </div>
              <span className={CLAY_PILL_CLASSES}>
                {ranking.insights.length} insights
              </span>
            </div>

            <div className="p-5 space-y-3">
              {ranking.insights.map((insight) => (
                <div
                  key={insight.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-3 flex flex-col sm:flex-row sm:items-center gap-3"
                >
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`h-2 w-2 rounded-full ${SEVERITY_DOT[insight.severity]}`}
                      aria-hidden="true"
                    />
                    <select
                      aria-label={`Severity for insight ${insight.id}`}
                      value={insight.severity}
                      onChange={(e) =>
                        onUpdateRankingInsight(insight.id, {
                          severity: e.target.value as ObservationSeverity,
                        })
                      }
                      className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-xs font-semibold text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                    >
                      {SEVERITY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <input
                    type="text"
                    aria-label={`Insight message ${insight.id}`}
                    value={insight.message}
                    onChange={(e) =>
                      onUpdateRankingInsight(insight.id, {
                        message: e.target.value,
                      })
                    }
                    className="flex-1 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />

                  <button
                    type="button"
                    onClick={() => onDeleteRankingInsight(insight.id)}
                    aria-label={`Delete ranking insight ${insight.id}`}
                    className="inline-flex items-center gap-1 self-end sm:self-auto rounded-md px-2 py-1 text-[11px] font-medium text-[#64748B] hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove
                  </button>
                </div>
              ))}

              <form
                onSubmit={handleCreateInsight}
                className="rounded-xl border border-dashed border-[#154CB3]/30 bg-[#FFFFFF]/80 p-3 flex flex-col sm:flex-row gap-2"
              >
                <select
                  aria-label="New ranking insight severity"
                  value={newInsightSeverity}
                  onChange={(e) =>
                    setNewInsightSeverity(e.target.value as ObservationSeverity)
                  }
                  className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                >
                  {SEVERITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Add ranking insight or cohort observation..."
                  aria-label="New ranking insight message"
                  value={newInsightMessage}
                  onChange={(e) => setNewInsightMessage(e.target.value)}
                  className="flex-1 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#154CB3]"
                >
                  <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                  Add Insight
                </button>
              </form>
            </div>
          </Card>
        </div>
      )}

      {/* 04 ESG */}
      {activeSubTab === "esg" && (
        <div role="tabpanel" aria-label="04 ESG" className="space-y-6">
          <Card accentColor="primary">
            <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  ESG Pillars (Environmental, Social, Governance)
                </h2>
                <p className="text-xs text-[#64748B]">
                  Adjust pillar readiness percentages; the institutional ESG composite score updates automatically.
                </p>
              </div>
              <span className={CLAY_PILL_CLASSES}>
                Composite Avg: {esgAverageScore}%
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-5">
              {esg.pillars.map((pillar) => (
                <div
                  key={pillar.id}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[#011F7B] font-mono text-xs font-bold text-[#FFBA09]">
                          {pillar.code}
                        </span>
                        <span className="text-sm font-semibold text-[#0F172A]">
                          {pillar.name}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#64748B]">
                        {pillar.owningUnit}
                      </p>
                    </div>
                    <StatusBadge status={pillar.status} />
                  </div>

                  <p className="text-xs text-[#64748B] leading-relaxed">
                    {pillar.keyDetail}
                  </p>

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-xs">
                      <label
                        htmlFor={`esg-score-${pillar.id}`}
                        className="font-medium text-[#64748B]"
                      >
                        Readiness (%)
                      </label>
                      <span className="font-mono font-bold text-[#011F7B] tabular-nums">
                        {pillar.scorePct}%
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        id={`esg-score-${pillar.id}`}
                        type="range"
                        min={0}
                        max={100}
                        value={pillar.scorePct}
                        aria-label={`${pillar.name} readiness percentage`}
                        onChange={(e) =>
                          onUpdateEsgPillar(pillar.id, {
                            scorePct: clampPct(Number(e.target.value)),
                          })
                        }
                        className="w-full accent-[#154CB3] cursor-pointer"
                      />
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={pillar.scorePct}
                        aria-label={`${pillar.name} readiness input`}
                        onChange={(e) =>
                          onUpdateEsgPillar(pillar.id, {
                            scorePct: clampPct(Number(e.target.value)),
                          })
                        }
                        className="w-16 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-right font-mono text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Sustainability Notes */}
            <Card accentColor="gold">
              <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  Sustainability Notes
                </h3>
                <span className={CLAY_PILL_CLASSES}>
                  {esg.notes.length} notes
                </span>
              </div>

              <div className="p-5 space-y-3">
                {esg.notes.map((note) => (
                  <div
                    key={note.id}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${SEVERITY_DOT[note.severity]}`}
                          aria-hidden="true"
                        />
                        <select
                          aria-label={`Severity for sustainability note ${note.id}`}
                          value={note.severity}
                          onChange={(e) =>
                            onUpdateSustainabilityNote(note.id, {
                              severity: e.target.value as ObservationSeverity,
                            })
                          }
                          className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-xs font-semibold text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        >
                          {SEVERITY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={() => onDeleteSustainabilityNote(note.id)}
                        aria-label={`Delete sustainability note ${note.id}`}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[#64748B] hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Remove
                      </button>
                    </div>

                    <textarea
                      rows={2}
                      aria-label={`Message for sustainability note ${note.id}`}
                      value={note.message}
                      onChange={(e) =>
                        onUpdateSustainabilityNote(note.id, {
                          message: e.target.value,
                        })
                      }
                      className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                    />
                  </div>
                ))}

                <form
                  onSubmit={handleCreateSustainabilityNote}
                  className="rounded-xl border border-dashed border-[#154CB3]/30 bg-[#FFFFFF]/80 p-3 flex flex-col sm:flex-row gap-2"
                >
                  <select
                    aria-label="New sustainability note severity"
                    value={newNoteSeverity}
                    onChange={(e) =>
                      setNewNoteSeverity(e.target.value as ObservationSeverity)
                    }
                    className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  >
                    {SEVERITY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="Add ESG telemetry or governance note..."
                    aria-label="New sustainability note message"
                    value={newNoteMessage}
                    onChange={(e) => setNewNoteMessage(e.target.value)}
                    className="flex-1 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#154CB3]"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                    Add
                  </button>
                </form>
              </div>
            </Card>

            {/* SDG Coverage */}
            <Card accentColor="blue">
              <div className="px-5 py-4 border-b border-[#E2E8F0]/80 flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-[#0F172A]">
                  SDG Coverage (SDG 4, SDG 5, SDG 13)
                </h3>
                <span className={CLAY_PILL_CLASSES}>
                  {esg.sdgCoverage.length} tracked
                </span>
              </div>

              <div className="p-5 space-y-3">
                {esg.sdgCoverage.map((row) => (
                  <div
                    key={row.id}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-[#011F7B]">
                          {row.sdg}
                        </span>
                        <span className="ml-2 text-sm font-semibold text-[#0F172A]">
                          {row.focusArea}
                        </span>
                      </div>
                      <StatusBadge
                        status={row.status}
                        label={row.statusLabel}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor={`sdg-status-${row.id}`}
                          className="block text-[11px] font-medium text-[#64748B]"
                        >
                          Coverage Tone
                        </label>
                        <select
                          id={`sdg-status-${row.id}`}
                          value={row.status}
                          onChange={(e) =>
                            onUpdateSdgCoverage(row.id, {
                              status: e.target.value as ReadinessStatus,
                            })
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        >
                          {READINESS_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor={`sdg-label-${row.id}`}
                          className="block text-[11px] font-medium text-[#64748B]"
                        >
                          Coverage Label
                        </label>
                        <input
                          id={`sdg-label-${row.id}`}
                          type="text"
                          value={row.statusLabel}
                          onChange={(e) =>
                            onUpdateSdgCoverage(row.id, {
                              statusLabel: e.target.value,
                            })
                          }
                          className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-semibold text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
});

export default ModulesDataTab;
