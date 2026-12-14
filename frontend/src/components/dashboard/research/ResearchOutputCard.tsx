"use client";

import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  FlaskConical,
  Minus,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import {
  RESEARCH_OUTPUT_CATEGORIES,
  type ResearchOutputCategoryItem,
} from "@/data/researchMock";
import type { DeltaTone } from "@/types/institutional";

export interface ResearchOutputCardProps {
  categories?: ResearchOutputCategoryItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const TREND_STYLE: Record<
  DeltaTone,
  {
    pillClasses: string;
    Icon: typeof ArrowUpRight;
  }
> = {
  positive: {
    pillClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    Icon: ArrowUpRight,
  },
  negative: {
    pillClasses: "bg-red-50/95 text-red-700 border-red-200/90",
    Icon: ArrowDownRight,
  },
  neutral: {
    pillClasses: "bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]",
    Icon: Minus,
  },
};

/**
 * Interactive Research Output by Category card displaying annual counts,
 * directional trends, and click-to-expand framework mapping and owning unit
 * details.
 */
export function ResearchOutputCard({
  categories = RESEARCH_OUTPUT_CATEGORIES,
  className,
}: ResearchOutputCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const handleToggle = (id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  };

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="Research Output by Category">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
              aria-hidden="true"
            >
              <FlaskConical className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
                Research Output by Category
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Institutional scholarly, IP, and incubation outputs for the
                current cycle
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums shrink-0 ${CLAY_SHADOW}`}
          >
            {categories.length} categories
          </span>
        </div>

        <div
          className="hidden sm:grid sm:grid-cols-12 items-center gap-4 px-5 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/80 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
          aria-hidden="true"
        >
          <div className="sm:col-span-6">CATEGORY</div>
          <div className="sm:col-span-3 text-right">THIS YEAR</div>
          <div className="sm:col-span-3 text-right">TREND</div>
        </div>

        <div className="divide-y divide-[#E2E8F0]" role="list">
          {categories.map((item) => {
            const isSelected = selectedId === item.id;
            const panelId = `research-output-detail-${item.id}`;
            const trendMeta = TREND_STYLE[item.trendTone];
            const TrendIcon = trendMeta.Icon;

            return (
              <div key={item.id} role="listitem">
                <button
                  type="button"
                  aria-expanded={isSelected}
                  aria-controls={panelId}
                  onClick={() => handleToggle(item.id)}
                  className={[
                    "w-full px-5 py-3.5 text-left transition-colors",
                    "grid grid-cols-1 sm:grid-cols-12 items-center gap-2.5 sm:gap-4",
                    "hover:bg-[#F8FAFC]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                    isSelected ? "bg-[#154CB3]/[0.04]" : "bg-transparent",
                  ].join(" ")}
                >
                  <div className="sm:col-span-6 min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] leading-snug truncate">
                      {item.category}
                    </div>
                  </div>

                  <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B] sm:hidden">
                      THIS YEAR
                    </span>
                    <span className="font-mono text-sm font-bold text-[#011F7B] tabular-nums">
                      {item.count}
                    </span>
                  </div>

                  <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${trendMeta.pillClasses} ${CLAY_SHADOW}`}
                    >
                      <TrendIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{item.trend}</span>
                    </span>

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
                    aria-label={`${item.category} details`}
                    className="bg-[#F8FAFC]/90 border-t border-[#E2E8F0] px-5 py-3.5"
                  >
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                          Framework Mapping
                        </dt>
                        <dd className="mt-1 font-mono text-xs font-medium text-[#011F7B] tabular-nums leading-snug">
                          {item.frameworkMapping}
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
                    </dl>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC]/70 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <span>Aligned with NAAC Criterion 3 &amp; NIRF RP metrics</span>
          <span className="text-[11px] font-medium text-[#64748B]">
            Click any category to inspect framework mapping &amp; unit
          </span>
        </div>
      </section>
    </Card>
  );
}

export default ResearchOutputCard;
