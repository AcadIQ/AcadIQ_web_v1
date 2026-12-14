"use client";

import type { ReactNode } from "react";
import {
  AlertTriangle,
  Banknote,
  Briefcase,
  Building2,
} from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { PLACEMENT_KPIS } from "@/data/placementMock";
import type { DeltaTone, KpiMetric } from "@/types/institutional";

export interface PlacementKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "placement-rate": <Briefcase className="h-4 w-4" />,
  "avg-package": <Banknote className="h-4 w-4" />,
  "recruiters-visited": <Building2 className="h-4 w-4" />,
  "skill-gap-flags": <AlertTriangle className="h-4 w-4" />,
};

const DELTA_TO_DIRECTION: Record<DeltaTone, KpiTrend["direction"]> = {
  positive: "up",
  negative: "down",
  neutral: "flat",
};

/**
 * 4-column responsive KPI strip for Module 10 (Placement & Employability),
 * rendering placement rate, average package, recruiter visits, and skill-gap flags.
 */
export function PlacementKpiStrip({
  kpis = PLACEMENT_KPIS,
  className,
}: PlacementKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Placement and employability key performance indicators">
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
              icon={KPI_ICON_MAP[metric.id] ?? <Briefcase className="h-4 w-4" />}
              className="h-full"
            />
          );
        })}
      </div>
    </section>
  );
}

export default PlacementKpiStrip;
