"use client";

import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { FrameworkReadinessItem } from "@/types/institutional";

export interface FrameworkReadinessCardProps {
  items: FrameworkReadinessItem[];
  className?: string;
}

function formatSyncedTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return `${new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date)} UTC`;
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
    <Card accentColor="primary" className={className}>
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-[#011F7B]">
            Framework Readiness
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Cross-framework compliance posture across shared institutional elements
          </p>
        </div>
        <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] tabular-nums">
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
                  "hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                  isSelected ? "bg-[#F8FAFC]" : "bg-[#FFFFFF]",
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
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#011F7B] to-[#154CB3] transition-all duration-500 ease-out"
                      style={{ width: `${clampedScore}%` }}
                    />
                  </div>
                </div>

                <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2.5">
                  <span className="text-sm font-semibold text-[#011F7B] tabular-nums">
                    {item.scorePct}%
                  </span>
                  <StatusBadge status={item.status} />
                  <ChevronDown
                    aria-hidden="true"
                    className={[
                      "h-4 w-4 text-[#64748B] shrink-0 transition-transform duration-200",
                      isSelected ? "rotate-180 text-[#011F7B]" : "",
                    ].join(" ")}
                  />
                </div>
              </button>

              {isSelected && (
                <div
                  id={panelId}
                  role="region"
                  aria-label={`${item.shortCode} framework details`}
                  className="bg-[#F8FAFC] border-t border-[#E2E8F0] px-5 py-3.5"
                >
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Shared Elements
                      </dt>
                      <dd className="mt-1 text-sm font-semibold text-[#0F172A] tabular-nums">
                        {item.sharedElementsCount}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Open Gaps
                      </dt>
                      <dd
                        className={[
                          "mt-1 text-sm font-semibold tabular-nums",
                          item.openGapsCount > 0
                            ? "text-amber-700"
                            : "text-emerald-700",
                        ].join(" ")}
                      >
                        {item.openGapsCount}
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
                      <dd className="mt-1 text-xs font-medium text-[#0F172A] tabular-nums leading-snug">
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

      <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC]/70 px-5 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#64748B]">
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-emerald-600 shrink-0"
            aria-hidden="true"
          />
          On track &ge; 80%
        </span>
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-amber-500 shrink-0"
            aria-hidden="true"
          />
          Watch 60&ndash;79%
        </span>
        <span className="inline-flex items-center gap-1.5 tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-rose-600 shrink-0"
            aria-hidden="true"
          />
          At risk &lt; 60%
        </span>
      </div>
    </Card>
  );
}

export default FrameworkReadinessCard;
