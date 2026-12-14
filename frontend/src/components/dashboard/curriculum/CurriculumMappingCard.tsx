"use client";

import { useState } from "react";
import { BookOpenCheck, ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  CURRICULUM_DEPARTMENTS,
  type CurriculumDepartmentItem,
} from "@/data/curriculumMock";
import type { ReadinessStatus } from "@/types/institutional";

export interface CurriculumMappingCardProps {
  departments?: CurriculumDepartmentItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const PROGRESS_BAR_CLASSES: Record<ReadinessStatus, string> = {
  on_track: "bg-gradient-to-r from-[#011F7B] to-[#154CB3]",
  watch: "bg-[#FFBA09]",
  at_risk: "bg-rose-600",
};

const CODE_PILL_CLASSES: Record<ReadinessStatus, string> = {
  on_track: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
  watch: "bg-[#FFBA09]/20 text-[#011F7B] border-[#FFBA09]/55",
  at_risk: "bg-rose-50 text-rose-700 border-rose-200/90",
};

/**
 * Interactive Curriculum Mapping Completeness card displaying department-level
 * CO-PO-PSO mapping progress, claymorphic department code pills, StatusBadge
 * indicators, and click-to-expand ownership & verification details.
 */
export function CurriculumMappingCard({
  departments = CURRICULUM_DEPARTMENTS,
  className,
}: CurriculumMappingCardProps) {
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
            <BookOpenCheck className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Curriculum Mapping Completeness
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Department-level CO-PO-PSO &amp; assessment mapping coverage
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
        >
          {departments.length} departments
        </span>
      </div>

      <div className="divide-y divide-[#E2E8F0]" role="list">
        {departments.map((dept) => {
          const isExpanded = expandedId === dept.id;
          const panelId = `curriculum-dept-detail-${dept.id}`;
          const clampedPct = Math.max(0, Math.min(100, dept.completenessPct));

          return (
            <div key={dept.id} role="listitem">
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={panelId}
                onClick={() => handleToggle(dept.id)}
                className={[
                  "w-full px-6 py-4 text-left transition-colors",
                  "grid grid-cols-1 md:grid-cols-12 items-center gap-3 md:gap-4",
                  "hover:bg-[#F8FAFC]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                  isExpanded ? "bg-[#154CB3]/[0.03]" : "bg-transparent",
                ].join(" ")}
              >
                <div className="md:col-span-5 flex items-center gap-3 min-w-0">
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-bold tracking-tight ${CODE_PILL_CLASSES[dept.status]} ${CLAY_SHADOW}`}
                  >
                    {dept.code}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] leading-snug truncate">
                      {dept.department}
                    </div>
                    <div className="text-xs text-[#64748B] truncate tabular-nums">
                      {dept.coursesCount} courses &middot; {dept.owningUnit}
                    </div>
                  </div>
                </div>

                <div className="md:col-span-3 w-full" aria-hidden="true">
                  <div className="h-2 w-full rounded-full bg-[#E2E8F0]/80 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ease-out ${PROGRESS_BAR_CLASSES[dept.status]}`}
                      style={{ width: `${clampedPct}%` }}
                    />
                  </div>
                </div>

                <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2.5">
                  <span className="text-sm font-semibold text-[#011F7B] tabular-nums">
                    {dept.completenessPct}%
                  </span>
                  <StatusBadge status={dept.status} />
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
                  aria-label={`${dept.department} mapping details`}
                  className="bg-[#F8FAFC]/90 border-t border-[#E2E8F0] px-6 py-4"
                >
                  <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Owning Unit
                      </dt>
                      <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                        {dept.owningUnit}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Courses Mapped
                      </dt>
                      <dd className="mt-1 text-xs font-semibold text-[#011F7B] tabular-nums leading-snug">
                        {dept.coursesCount}
                      </dd>
                    </div>

                    <div>
                      <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Verification Detail
                      </dt>
                      <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                        {dept.detail}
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
            On track &ge; 90%
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <span
              className="h-2 w-2 rounded-full bg-[#FFBA09] shrink-0"
              aria-hidden="true"
            />
            Watch &lt; 90%
          </span>
        </div>
        <span className="text-[11px] font-medium text-[#64748B]">
          Click a department to inspect mapping details
        </span>
      </div>
    </Card>
  );
}

export default CurriculumMappingCard;
