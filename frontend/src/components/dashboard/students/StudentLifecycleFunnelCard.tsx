"use client";

import { useState } from "react";
import { Building2, ChevronDown, Filter } from "lucide-react";
import { Card } from "@/components/ui/Card";
import {
  STUDENT_FUNNEL_STAGES,
  type StudentFunnelStage,
} from "@/data/studentMock";
import type { KpiAccent } from "@/types/institutional";

export interface StudentLifecycleFunnelCardProps {
  stages?: StudentFunnelStage[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const BAR_TONE_CLASSES: Record<KpiAccent, string> = {
  primary: "bg-[#011F7B]",
  gold: "bg-[#FFBA09]",
  blue: "bg-[#154CB3]",
};

const COUNT_TONE_CLASSES: Record<KpiAccent, string> = {
  primary: "text-[#011F7B]",
  gold: "text-[#0F172A]",
  blue: "text-[#154CB3]",
};

/**
 * Interactive Student Lifecycle Funnel card displaying cohort progression
 * from intake to placement with tactile clay funnel bars and expandable
 * owning-unit & methodology details.
 */
export function StudentLifecycleFunnelCard({
  stages = STUDENT_FUNNEL_STAGES,
  className,
}: StudentLifecycleFunnelCardProps) {
  const [expandedStageId, setExpandedStageId] = useState<string | null>(null);

  const toggleStage = (id: string) => {
    setExpandedStageId((prev) => (prev === id ? null : id));
  };

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="Student lifecycle funnel">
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
                Student Lifecycle Funnel
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Intake-to-placement cohort progression &amp; risk intervention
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
            const barWidth = Math.min(Math.max(item.pctOfIntake, 6), 100);

            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => toggleStage(item.id)}
                  className="w-full px-6 py-4 text-left transition-colors hover:bg-[#F8FAFC]/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]"
                >
                  <div className="flex items-center justify-between gap-3 mb-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-sm font-semibold text-[#0F172A] truncate">
                        {item.stage}
                      </span>
                      {item.tone === "gold" && (
                        <span className="inline-flex items-center rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#0F172A]">
                          Intervention
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`text-base font-bold tracking-tight tabular-nums ${COUNT_TONE_CLASSES[item.tone]}`}
                      >
                        {item.displayCount}
                      </span>
                      <span className="font-mono text-xs text-[#64748B] tabular-nums w-10 text-right">
                        {item.pctOfIntake}%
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
                      className={`h-full rounded-full transition-all duration-300 ${BAR_TONE_CLASSES[item.tone]} ${CLAY_SHADOW}`}
                      style={{ width: `${barWidth}%` }}
                    />
                  </div>
                </button>

                {isExpanded && (
                  <div className="px-6 pb-4">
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

export default StudentLifecycleFunnelCard;
