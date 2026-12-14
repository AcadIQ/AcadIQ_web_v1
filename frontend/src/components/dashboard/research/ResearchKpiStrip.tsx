"use client";

import type { ReactNode } from "react";
import {
  BookOpen,
  Briefcase,
  GraduationCap,
  Lightbulb,
} from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { RESEARCH_KPIS } from "@/data/researchMock";
import type { DeltaTone, KpiMetric } from "@/types/institutional";

export interface ResearchKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  publications: <BookOpen className="h-4 w-4" />,
  "patents-filed": <Lightbulb className="h-4 w-4" />,
  "funded-projects": <Briefcase className="h-4 w-4" />,
  "phd-output": <GraduationCap className="h-4 w-4" />,
};

const DELTA_TO_DIRECTION: Record<DeltaTone, KpiTrend["direction"]> = {
  positive: "up",
  negative: "down",
  neutral: "flat",
};

/**
 * 4-column responsive KPI strip for Module 05 (Research & Innovation),
 * rendering institutional research metrics via glassmorphic KpiCard surfaces.
 */
export function ResearchKpiStrip({
  kpis = RESEARCH_KPIS,
  className,
}: ResearchKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Research and innovation key performance indicators">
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
              icon={KPI_ICON_MAP[metric.id] ?? <BookOpen className="h-4 w-4" />}
              className="h-full"
            />
          );
        })}
      </div>
    </section>
  );
}

export default ResearchKpiStrip;
