"use client";

import { useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Info,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import type {
  KeyObservationItem,
  ObservationStatus,
  OverviewObservationSeverity,
} from "@/types/institutional";

export interface KeyObservationsCardProps {
  observations: KeyObservationItem[];
  className?: string;
}

type ObservationFilter = "all" | "critical" | "warning" | "info";

const FILTER_OPTIONS: { id: ObservationFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "critical", label: "Critical" },
  { id: "warning", label: "Warning" },
  { id: "info", label: "Info" },
];

const SEVERITY_BADGE_CONFIG: Record<
  OverviewObservationSeverity,
  {
    wrapperClasses: string;
    pillClasses: string;
    Icon: typeof Info;
    label: string;
  }
> = {
  critical: {
    wrapperClasses: "bg-red-50 text-red-700 border-red-200",
    pillClasses: "bg-red-50 text-red-800 border-red-200",
    Icon: AlertOctagon,
    label: "Critical",
  },
  warning: {
    wrapperClasses: "bg-[#FFBA09]/20 text-[#0F172A] border-[#FFBA09]/60",
    pillClasses: "bg-[#FFBA09]/20 text-[#0F172A] border-[#FFBA09]/60",
    Icon: AlertTriangle,
    label: "Warning",
  },
  info: {
    wrapperClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    pillClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    Icon: Info,
    label: "Info",
  },
  positive: {
    wrapperClasses: "bg-emerald-50 text-emerald-800 border-emerald-200",
    pillClasses: "bg-emerald-50 text-emerald-800 border-emerald-200",
    Icon: CheckCircle2,
    label: "Verified",
  },
};

const OBSERVATION_STATUS_CONFIG: Record<
  ObservationStatus,
  { label: string; classes: string }
> = {
  open: {
    label: "Open",
    classes: "border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A]",
  },
  acknowledged: {
    label: "Acknowledged",
    classes: "border-[#154CB3]/25 bg-[#154CB3]/8 text-[#011F7B]",
  },
  resolved: {
    label: "Resolved",
    classes: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
};

function matchesObservationFilter(
  severity: OverviewObservationSeverity,
  filter: ObservationFilter,
): boolean {
  if (filter === "all") {
    return true;
  }
  if (filter === "info") {
    return severity === "info" || severity === "positive";
  }
  return severity === filter;
}

/**
 * Filterable institutional observations card highlighting open compliance
 * exceptions, warning signals, and informational updates.
 */
export function KeyObservationsCard({
  observations,
  className,
}: KeyObservationsCardProps) {
  const [activeFilter, setActiveFilter] = useState<ObservationFilter>("all");

  const filteredObservations = useMemo(
    () =>
      observations.filter((item) =>
        matchesObservationFilter(item.rawSeverity ?? item.severity, activeFilter),
      ),
    [observations, activeFilter],
  );

  return (
    <Card
      className={["flex flex-col", className].filter(Boolean).join(" ")}
      aria-label="Key institutional observations"
    >
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
              aria-hidden="true"
            >
              <BellRing className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
                Key Observations
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Cross-framework signals &amp; compliance exceptions
              </p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0F172A] tabular-nums shrink-0">
            {filteredObservations.length}
          </span>
        </div>

        {observations.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter observations by severity"
          >
            {FILTER_OPTIONS.map((option) => {
              const isActive = activeFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setActiveFilter(option.id)}
                  className={[
                    "cursor-pointer px-3 py-1 rounded-full text-xs font-medium border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]",
                    isActive
                      ? "bg-[#011F7B] text-white border-[#011F7B]"
                      : "bg-white text-[#475569] border-[#E2E8F0] hover:border-[#154CB3] hover:text-[#011F7B]",
                  ].join(" ")}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {observations.length === 0 ? (
        <div className="p-5">
          <EmptyState
            title="All institutional signals resolved"
            description="No open compliance exceptions or executive observations require attention right now."
            icon={CheckCircle2}
            className="border-dashed shadow-none"
          />
        </div>
      ) : filteredObservations.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm text-[#64748B]">
            No observations match the selected filter.
          </p>
          <button
            type="button"
            onClick={() => setActiveFilter("all")}
            className="mt-2 cursor-pointer text-xs font-semibold text-[#154CB3] hover:text-[#011F7B] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3] rounded"
          >
            Show all observations
          </button>
        </div>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
          {filteredObservations.map((obs) => {
            const effectiveSeverity = obs.rawSeverity ?? obs.severity;
            const config =
              SEVERITY_BADGE_CONFIG[effectiveSeverity] ??
              SEVERITY_BADGE_CONFIG.info;
            const SeverityIcon = config.Icon;
            const statusConfig = obs.status
              ? OBSERVATION_STATUS_CONFIG[obs.status]
              : null;

            return (
              <li
                key={obs.id}
                className="px-5 py-4 flex items-start gap-3.5 transition-colors hover:bg-[#F8FAFC]"
              >
                <span
                  className={[
                    "mt-0.5 h-8 w-8 rounded-xl border flex items-center justify-center shrink-0",
                    config.wrapperClasses,
                  ].join(" ")}
                  title={config.label}
                >
                  <SeverityIcon className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">{config.label}</span>
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${config.pillClasses}`}
                    >
                      {config.label}
                    </span>
                    {statusConfig && (
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusConfig.classes}`}
                      >
                        {statusConfig.label}
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm font-semibold text-[#0F172A] leading-snug text-balance">
                    {obs.title}
                  </h3>
                  <p className="mt-1 text-xs text-[#64748B] leading-relaxed">
                    {obs.description}
                  </p>

                  {(obs.frameworkTags?.length || obs.owningUnit) && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {obs.frameworkTags?.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center rounded-full border border-[#154CB3]/20 bg-[#154CB3]/8 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#011F7B]"
                        >
                          {tag}
                        </span>
                      ))}
                      {obs.owningUnit && (
                        <span className="text-xs text-[#64748B]">
                          {obs.owningUnit}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

export default KeyObservationsCard;
