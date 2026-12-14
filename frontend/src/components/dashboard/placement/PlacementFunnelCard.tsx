"use client";

import { useState } from "react";
import { Building2, ChevronDown, Filter } from "lucide-react";
import { Card } from "@/components/ui/Card";
import {
  PLACEMENT_FUNNEL_STAGES,
  type PlacementFunnelStageItem,
} from "@/data/placementMock";

export interface PlacementFunnelCardProps {
  stages?: PlacementFunnelStageItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

/**
 * Interactive Placement Funnel card displaying graduating cohort progression
 * from eligibility to accepted offers with tactile claymorphic gradient bars
 * and click-to-expand stage details.
 */
export function PlacementFunnelCard({
  stages = PLACEMENT_FUNNEL_STAGES,
  className,
}: PlacementFunnelCardProps) {
  const [expandedStageId, setExpandedStageId] = useState<string | null>(null);

  const toggleStage = (id: string) => {
    setExpandedStageId((prev) => (prev === id ? null : id));
  };

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="Placement funnel">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
              aria-hidden="true"
            >
              <Filter className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
                Placement Funnel
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Graduating cohort progression from eligibility to offer acceptance
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums shrink-0 ${CLAY_SHADOW}`}
          >
            {stages.length} stages
          </span>
        </div>

        <ul className="divide-y divide-[#E2E8F0]">
          {stages.map((item) => {
            const isExpanded = expandedStageId === item.id;
            const detailRegionId = `placement-stage-detail-${item.id}`;
            const barWidth = Math.min(Math.max(item.pctOfEligible, 6), 100);

            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={detailRegionId}
                  onClick={() => toggleStage(item.id)}
                  className="w-full px-6 py-4 text-left transition-colors hover:bg-[#F8FAFC]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]"
                >
                  <div className="flex items-center justify-between gap-3 mb-2.5">
                    <span className="text-sm font-semibold text-[#0F172A] truncate">
                      {item.stage}
                    </span>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-base font-bold tracking-tight tabular-nums text-[#011F7B]">
                        {item.displayCount}
                      </span>
                      <span className="font-mono text-xs text-[#64748B] tabular-nums w-10 text-right">
                        {item.pctOfEligible}%
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 text-[#64748B] transition-transform duration-200 ${
                          isExpanded ? "rotate-180 text-[#011F7B]" : ""
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </div>

                  <div
                    className="h-3 w-full rounded-full bg-[#F8FAFC] border border-[#E2E8F0] overflow-hidden"
                    aria-hidden="true"
                  >
                    <div
                      className={`h-full rounded-full bg-gradient-to-r from-[#011F7B] to-[#154CB3] transition-all duration-300 ${CLAY_SHADOW}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </button>

                {isExpanded && (
                  <div
                    id={detailRegionId}
                    role="region"
                    aria-label={`${item.stage} details`}
                    className="px-6 pb-4"
                  >
                    <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 flex flex-col gap-1.5">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#011F7B]">
                        <Building2
                          className="h-3.5 w-3.5 shrink-0 text-[#154CB3]"
                          aria-hidden="true"
                        />
                        <span>{item.owningUnit}</span>
                      </div>
                      <p className="text-xs text-[#64748B] leading-relaxed">
                        {item.detail}
                      </p>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
  );
}

export default PlacementFunnelCard;
