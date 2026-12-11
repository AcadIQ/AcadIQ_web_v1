"use client";

import { useState } from "react";
import { ChevronDown, Leaf } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { ESG_PILLARS, type EsgPillarItem } from "@/data/esgMock";
import type { ReadinessStatus } from "@/types/institutional";

export interface EsgPillarsCardProps {
  pillars?: EsgPillarItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const PROGRESS_BAR_CLASSES: Record<ReadinessStatus, string> = {
  on_track: "bg-gradient-to-r from-[#011F7B] to-[#154CB3]",
  watch: "bg-[#FFBA09]",
  at_risk: "bg-rose-600",
};

const PILLAR_PILL_CLASSES: Record<ReadinessStatus, string> = {
  on_track: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
  watch: "bg-[#FFBA09]/20 text-[#011F7B] border-[#FFBA09]/55",
  at_risk: "bg-rose-50 text-rose-700 border-rose-200/90",
};

/**
 * Interactive ESG Pillars card displaying Environmental, Social, and Governance
 * readiness scores, smooth horizontal progress bars, claymorphic E/S/G badges,
 * and click-to-expand unit ownership and key detail panels.
 */
export function EsgPillarsCard({
  pillars = ESG_PILLARS,
  className,
}: EsgPillarsCardProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const handleToggle = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <div className="px-6 py-5 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <Leaf className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              ESG Pillars
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Institutional readiness across Environmental, Social &amp;
              Governance indicators
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
        >
          {pillars.length} pillars
        </span>
      </div>

      <div className="divide-y divide-[#E2E8F0]" role="list">
        {pillars.map((pillar) => {
          const isExpanded = expandedId === pillar.id;
          const panelId = `esg-pillar-detail-${pillar.id}`;
          const clampedScore = Math.max(0, Math.min(100, pillar.scorePct));

          return (
            <div key={pillar.id} role="listitem">
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={panelId}
                onClick={() => handleToggle(pillar.id)}
                className={[
                  "w-full px-6 py-4 text-left transition-colors",
                  "grid grid-cols-1 md:grid-cols-12 items-center gap-3 md:gap-4",
                  "hover:bg-[#F8FAFC]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                  isExpanded ? "bg-[#154CB3]/[0.03]" : "bg-transparent",
                ].join(" ")}
              >
                <div className="md:col-span-5 flex items-center gap-3 min-w-0">
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-bold tracking-tight ${PILLAR_PILL_CLASSES[pillar.status]} ${CLAY_SHADOW}`}
                  >
                    {pillar.code}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] leading-snug truncate">
                      {pillar.name}
                    </div>
                    <div className="text-xs text-[#64748B] truncate">
                      {pillar.owningUnit}
                    </div>
                  </div>
                </div>

                <div className="md:col-span-3 w-full" aria-hidden="true">
                  <div className="h-2 w-full rounded-full bg-[#E2E8F0]/80 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ease-out ${PROGRESS_BAR_CLASSES[pillar.status]}`}
                      style={{ width: `${clampedScore}%` }}
                    />
                  </div>
                </div>

                <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2.5">
                  <span className="text-sm font-semibold text-[#011F7B] tabular-nums">
                    {pillar.scorePct}%
                  </span>
                  <StatusBadge status={pillar.status} />
                  <ChevronDown
                    aria-hidden="true"
                    className={[
                      "h-4 w-4 shrink-0 transition-transform duration-200",
                      isExpanded
                        ? "rotate-180 text-[#154CB3]"
                        : "text-[#64748B]",
                    ].join(" ")}
                  />
                </div>
              </button>

              {isExpanded && (
                <div
                  id={panelId}
                  role="region"
                  aria-label={`${pillar.name} pillar details`}
                  className="bg-[#F8FAFC]/90 border-t border-[#E2E8F0] px-6 py-4"
                >
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Owning Unit
                      </dt>
                      <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                        {pillar.owningUnit}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Key Detail
                      </dt>
                      <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                        {pillar.keyDetail}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC]/70 px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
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
              className="h-2 w-2 rounded-full bg-rose-600 shrink-0"
              aria-hidden="true"
            />
            At risk &lt; 60%
          </span>
        </div>
        <span className="text-[11px] font-medium text-[#64748B]">
          Click a pillar to inspect ownership &amp; detail
        </span>
      </div>
    </Card>
  );
}

export default EsgPillarsCard;
