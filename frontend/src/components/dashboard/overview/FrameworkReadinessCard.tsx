"use client";

import { useState } from "react";
import { BarChart3, ChevronDown } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { FrameworkReadinessItem, ReadinessStatus } from "@/types/institutional";

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const PROGRESS_BAR_CLASSES: Record<ReadinessStatus, string> = {
  on_track: "bg-gradient-to-r from-[#011F7B] to-[#154CB3]",
  watch: "bg-[#FFBA09]",
  at_risk: "bg-red-600",
};

const SYNC_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export interface FrameworkReadinessCardProps {
  items: FrameworkReadinessItem[];
  className?: string;
}

function formatSyncedTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return `${SYNC_TIMESTAMP_FORMATTER.format(date)} UTC`;
}

/**
 * Interactive framework readiness posture card with keyboard-accessible
 * inline drill-down details per compliance framework.
 */
export function FrameworkReadinessCard({
  items,
  className,
}: FrameworkReadinessCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const handleToggle = (id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  };

  return (
    <section
      aria-label="Framework readiness posture"
      className={[
        "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="h-[3px] w-full bg-[#011F7B]" aria-hidden="true" />

      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <BarChart3 className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Framework Readiness
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Cross-framework compliance posture across shared institutional elements
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
        >
          {items.length} frameworks
        </span>
      </div>

      <div className="divide-y divide-[#E2E8F0]" role="list">
        {items.map((item) => {
          const isSelected = selectedId === item.id;
          const panelId = `framework-detail-${item.id}`;
          const clampedScore = Math.max(0, Math.min(100, item.scorePct));

          return (
            <div key={item.id} role="listitem">
              <button
                type="button"
                aria-expanded={isSelected}
                aria-controls={panelId}
                onClick={() => handleToggle(item.id)}
                className={[
                  "w-full px-5 py-3.5 text-left transition-colors",
                  "grid grid-cols-1 md:grid-cols-12 items-center gap-3 md:gap-4",
                  "hover:bg-[#F8FAFC]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                  isSelected ? "bg-[#154CB3]/[0.04]" : "bg-transparent",
                ].join(" ")}
              >
                <div className="md:col-span-4 min-w-0">
                  <div className="text-sm font-semibold text-[#0F172A] leading-snug">
                    {item.shortCode}
                  </div>
                  <div className="text-xs text-[#64748B] truncate">
                    {item.name}
                  </div>
                </div>

                <div className="md:col-span-4 w-full" aria-hidden="true">
                  <div className="h-2.5 w-full rounded-full bg-[#E2E8F0]/75 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ease-out ${PROGRESS_BAR_CLASSES[item.status]}`}
                      style={{ width: `${clampedScore}%` }}
                    />
                  </div>
                </div>

                <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2.5">
                  <span className="font-mono text-sm font-semibold text-[#011F7B] tabular-nums">
                    {item.scorePct}%
                  </span>
                  <StatusBadge status={item.status} className={CLAY_SHADOW} />
                  <ChevronDown
                    aria-hidden="true"
                    className={[
                      "h-4 w-4 shrink-0 transition-transform duration-200",
                      isSelected
                        ? "rotate-180 text-[#154CB3]"
                        : "text-[#64748B]",
                    ].join(" ")}
                  />
                </div>
              </button>

              {isSelected && (
                <div
                  id={panelId}
                  role="region"
                  aria-label={`${item.shortCode} framework details`}
                  className="bg-[#F8FAFC]/85 border-t border-[#E2E8F0] px-5 py-3.5"
                >
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Shared Elements
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                        {item.sharedElementsCount}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Open Gaps
                      </dt>
                      <dd className="mt-1">
                        <span
                          className={[
                            "inline-flex items-center rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums border",
                            CLAY_SHADOW,
                            item.openGapsCount > 0
                              ? "border-[#FFBA09]/60 bg-[#FFBA09]/18 text-[#0F172A]"
                              : "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]",
                          ].join(" ")}
                        >
                          {item.openGapsCount}
                        </span>
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Owning Unit
                      </dt>
                      <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                        {item.owningUnit}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Last Synced
                      </dt>
                      <dd className="mt-1 font-mono text-xs font-medium text-[#0F172A] tabular-nums leading-snug">
                        {formatSyncedTimestamp(item.lastSyncedAt)}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC]/80 px-5 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#64748B]">
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-[#154CB3] shrink-0"
            aria-hidden="true"
          />
          On track &ge; 80%
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-[#FFBA09] shrink-0"
            aria-hidden="true"
          />
          Watch 60&ndash;79%
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-red-600 shrink-0"
            aria-hidden="true"
          />
          At risk &lt; 60%
        </span>
      </div>
    </section>
  );
}

export default FrameworkReadinessCard;
