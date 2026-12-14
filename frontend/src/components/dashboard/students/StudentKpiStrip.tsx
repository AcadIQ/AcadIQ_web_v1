"use client";

import type { ReactNode } from "react";
import {
  AlertTriangle,
  Briefcase,
  TrendingUp,
  Users,
} from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { STUDENT_KPIS } from "@/data/studentMock";
import type { DeltaTone, KpiMetric } from "@/types/institutional";

export interface StudentKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "total-students": <Users className="h-4 w-4" />,
  "at-risk-flags": <AlertTriangle className="h-4 w-4" />,
  "retention-rate": <TrendingUp className="h-4 w-4" />,
  "placement-rate": <Briefcase className="h-4 w-4" />,
};

const DELTA_TO_DIRECTION: Record<DeltaTone, KpiTrend["direction"]> = {
  positive: "up",
  negative: "down",
  neutral: "flat",
};

/**
 * 4-column responsive KPI strip for Module 06 (Student Intelligence),
 * rendering institutional enrolment, risk, retention, and placement metrics.
 */
export function StudentKpiStrip({
  kpis = STUDENT_KPIS,
  className,
}: StudentKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Student intelligence key performance indicators">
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

export default StudentKpiStrip;
