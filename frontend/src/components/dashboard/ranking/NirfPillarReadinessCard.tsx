"use client";

import { useMemo, useState } from "react";
import { Award, ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { NIRF_PILLARS, type NirfPillarItem } from "@/data/rankingMock";
import type { ReadinessStatus } from "@/types/institutional";

export interface NirfPillarReadinessCardProps {
  items?: NirfPillarItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const PROGRESS_BAR_CLASSES: Record<ReadinessStatus, string> = {
  on_track: "bg-gradient-to-r from-[#011F7B] to-[#154CB3]",
  watch: "bg-[#FFBA09]",
  at_risk: "bg-red-600",
};

/**
 * Interactive NIRF Pillar Readiness card (2025 Methodology) with weighted
 * readiness bars, StatusBadge pills, and click-to-expand unit drill-down.
 */
export function NirfPillarReadinessCard({
  items = NIRF_PILLARS,
  className,
}: NirfPillarReadinessCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { onTrackCount, weightedScore } = useMemo(() => {
    if (items.length === 0) {
      return { onTrackCount: 0, weightedScore: 0 };
    }
    const onTrack = items.filter((item) => item.status === "on_track").length;
    const totalWeight = items.reduce((acc, item) => acc + item.weightPct, 0);
    const weighted =
      totalWeight > 0
        ? items.reduce(
            (acc, item) => acc + (item.readinessPct * item.weightPct) / 100,
            0,
          )
        : 0;
    return {
      onTrackCount: onTrack,
      weightedScore: Math.round(weighted),
    };
  }, [items]);

  const handleToggle = (id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  };

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="NIRF Pillar Readiness — 2025 Methodology">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
              aria-hidden="true"
            >
              <Award className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
                NIRF Pillar Readiness &mdash; 2025 Methodology
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Weighted readiness posture across the 5 NIRF evaluation pillars
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
            >
              Weighted {weightedScore}%
            </span>
            <span className="inline-flex items-center rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums">
              {onTrackCount} / {items.length} on track
            </span>
          </div>
        </div>

        <div
          className="hidden md:grid md:grid-cols-12 items-center gap-4 px-5 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/80 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
          aria-hidden="true"
        >
          <div className="md:col-span-5">Pillar</div>
          <div className="md:col-span-1 text-right">Weight</div>
          <div className="md:col-span-3">Readiness</div>
          <div className="md:col-span-3 text-right">Status</div>
        </div>

        <div className="divide-y divide-[#E2E8F0]" role="list">
          {items.map((item) => {
            const isSelected = selectedId === item.id;
            const panelId = `nirf-pillar-detail-${item.id}`;
            const clampedReadiness = Math.max(
              0,
              Math.min(100, item.readinessPct),
            );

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
                    "hover:bg-[#F8FAFC]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                    isSelected ? "bg-[#154CB3]/[0.04]" : "bg-transparent",
                  ].join(" ")}
                >
                  <div className="md:col-span-5 flex items-center gap-3 min-w-0">
                    <span
                      className={`inline-flex h-8 w-10 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#F8FAFC] text-xs font-bold tracking-tight text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
                    >
                      {item.code}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#0F172A] leading-snug truncate">
                        {item.name}
                      </div>
                      <div className="text-xs text-[#64748B] truncate md:hidden">
                        Weight {item.weightPct}%
                      </div>
                    </div>
                  </div>

                  <div className="hidden md:block md:col-span-1 text-right">
                    <span className="font-mono text-xs font-semibold text-[#64748B] tabular-nums">
                      {item.weightPct}%
                    </span>
                  </div>

                  <div className="md:col-span-3 flex items-center gap-2.5 w-full">
                    <div
                      className="h-2 flex-1 rounded-full bg-[#E2E8F0]/80 overflow-hidden"
                      aria-hidden="true"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-500 ease-out ${PROGRESS_BAR_CLASSES[item.status]}`}
                        style={{ width: `${clampedReadiness}%` }}
                      />
                    </div>
                    <span className="text-sm font-semibold text-[#011F7B] tabular-nums shrink-0 w-10 text-right">
                      {item.readinessPct}%
                    </span>
                  </div>

                  <div className="md:col-span-3 flex items-center justify-between md:justify-end gap-2 shrink-0">
                    <StatusBadge status={item.status} />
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
                    aria-label={`${item.code} ${item.name} details`}
                    className="bg-[#F8FAFC]/90 border-t border-[#E2E8F0] px-5 py-3.5"
                  >
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                          Key Metric
                        </dt>
                        <dd className="mt-1 text-xs font-medium text-[#011F7B] tabular-nums leading-snug">
                          {item.keyMetric}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC]/70 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <span
                className="h-2 w-2 rounded-full bg-[#154CB3] shrink-0"
                aria-hidden="true"
              />
              On track &ge; 80%
            </span>
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <span
                className="h-2 w-2 rounded-full bg-[#FFBA09] shrink-0"
                aria-hidden="true"
              />
              Watch 60&ndash;79%
            </span>
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <span
                className="h-2 w-2 rounded-full bg-red-600 shrink-0"
                aria-hidden="true"
              />
              At risk &lt; 60%
            </span>
          </div>
          <span className="text-[11px] font-medium text-[#64748B]">
            Click any pillar to inspect unit &amp; key metric
          </span>
        </div>
      </section>
    </Card>
  );
}

export default NirfPillarReadinessCard;
