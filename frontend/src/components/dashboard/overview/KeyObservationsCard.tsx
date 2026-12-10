"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, BellRing, Check, X } from "lucide-react";
import type {
  KeyObservationItem,
  ObservationSeverity,
} from "@/types/institutional";

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

export interface KeyObservationsCardProps {
  observations: KeyObservationItem[];
  className?: string;
}

type ObservationFilter = "all" | ObservationSeverity;

const FILTER_OPTIONS: { id: ObservationFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "critical", label: "Critical" },
  { id: "warning", label: "Watch" },
  { id: "positive", label: "Verified" },
];

const SEVERITY_BADGE_CONFIG: Record<
  ObservationSeverity,
  {
    wrapperClasses: string;
    Icon: typeof Check;
    srLabel: string;
  }
> = {
  positive: {
    wrapperClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    Icon: Check,
    srLabel: "Verified",
  },
  warning: {
    wrapperClasses: "bg-[#FFBA09]/20 text-[#0F172A] border-[#FFBA09]/65",
    Icon: AlertTriangle,
    srLabel: "Watch",
  },
  critical: {
    wrapperClasses: "bg-red-50 text-red-700 border-red-200",
    Icon: X,
    srLabel: "Critical",
  },
};

/**
 * Filterable institutional observations card highlighting verified syncs,
 * watch items, and unresolved compliance gaps.
 */
export function KeyObservationsCard({
  observations,
  className,
}: KeyObservationsCardProps) {
  const [activeFilter, setActiveFilter] = useState<ObservationFilter>("all");

  const filteredObservations = useMemo(
    () =>
      activeFilter === "all"
        ? observations
        : observations.filter((item) => item.severity === activeFilter),
    [observations, activeFilter],
  );

  return (
    <section
      aria-label="Key institutional observations"
      className={[
        "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="h-[3px] w-full bg-[#154CB3]" aria-hidden="true" />

      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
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
          <span
            className={`inline-flex items-center rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/18 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0F172A] tabular-nums shrink-0 ${CLAY_SHADOW}`}
          >
            {filteredObservations.length}
          </span>
        </div>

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
                  "px-3 py-1 rounded-full text-xs font-medium border transition-all",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]",
                  isActive
                    ? `bg-[#011F7B] text-white border-[#011F7B] ${CLAY_SHADOW}`
                    : "bg-[#FFFFFF]/90 text-[#64748B] border-[#E2E8F0] hover:border-[#154CB3] hover:text-[#011F7B]",
                ].join(" ")}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {filteredObservations.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-sm text-[#64748B]">
            No observations match the selected filter.
          </p>
          <button
            type="button"
            onClick={() => setActiveFilter("all")}
            className="mt-2 text-xs font-semibold text-[#154CB3] hover:text-[#011F7B] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] rounded"
          >
            Show all observations
          </button>
        </div>
      ) : (
        <ul className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0]">
          {filteredObservations.map((obs) => {
            const config = SEVERITY_BADGE_CONFIG[obs.severity];
            const SeverityIcon = config.Icon;

            return (
              <li
                key={obs.id}
                className="px-5 py-4 flex items-start gap-3.5 transition-colors hover:bg-[#F8FAFC]/70"
              >
                <span
                  className={[
                    "mt-0.5 h-8 w-8 rounded-xl border flex items-center justify-center shrink-0",
                    config.wrapperClasses,
                    CLAY_SHADOW,
                  ].join(" ")}
                  title={config.srLabel}
                >
                  <SeverityIcon className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">{config.srLabel}</span>
                </span>

                <div className="min-w-0 flex-1">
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
                          className="inline-flex items-center rounded-full border border-[#154CB3]/20 bg-[#154CB3]/6 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#154CB3]"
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
    </section>
  );
}

export default KeyObservationsCard;
