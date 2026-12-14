"use client";

import type { ReactNode } from "react";
import { Award, Clock, GraduationCap, Users } from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { FACULTY_KPIS } from "@/data/facultyMock";
import type { DeltaTone, KpiMetric } from "@/types/institutional";

export interface FacultyKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "total-faculty": <Users className="h-4 w-4" />,
  "phd-qualified": <GraduationCap className="h-4 w-4" />,
  "avg-workload": <Clock className="h-4 w-4" />,
  "pd-participation": <Award className="h-4 w-4" />,
};

const DELTA_TO_DIRECTION: Record<DeltaTone, KpiTrend["direction"]> = {
  positive: "up",
  negative: "down",
  neutral: "flat",
};

/**
 * 4-column responsive KPI strip for Module 07 (Faculty Intelligence),
 * rendering institutional faculty metrics via glassmorphic KpiCard surfaces.
 */
export function FacultyKpiStrip({
  kpis = FACULTY_KPIS,
  className,
}: FacultyKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Faculty intelligence key performance indicators">
      <div className={gridClasses}>
        {kpis.map((metric) => {
          const trend: KpiTrend | undefined = metric.trend
            ? {
                direction: metric.deltaTone
                  ? DELTA_TO_DIRECTION[metric.deltaTone]
                  : "flat",
                text: metric.trend,
              }
            : undefined;

          return (
            <KpiCard
              key={metric.id}
              label={metric.label}
              value={metric.value}
              unit={metric.unit}
              subtext={metric.subtext}
              trend={trend}
              accent={metric.accent}
              icon={KPI_ICON_MAP[metric.id] ?? <Users className="h-4 w-4" />}
              className="h-full"
            />
          );
        })}
      </div>
    </section>
  );
}

export default FacultyKpiStrip;
