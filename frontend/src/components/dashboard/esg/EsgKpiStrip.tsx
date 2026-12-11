"use client";

import type { ReactNode } from "react";
import { Activity, Globe2, Leaf, Users } from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { ESG_KPIS } from "@/data/esgMock";
import type { KpiMetric } from "@/types/institutional";

export interface EsgKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "esg-composite": <Leaf className="h-4 w-4" />,
  "sdgs-mapped": <Globe2 className="h-4 w-4" />,
  "environmental-data": <Activity className="h-4 w-4" />,
  "social-score": <Users className="h-4 w-4" />,
};

function toKpiTrend(metric: KpiMetric): KpiTrend | undefined {
  if (!metric.trend) {
    return undefined;
  }

  const direction: KpiTrend["direction"] =
    metric.deltaTone === "positive"
      ? "up"
      : metric.deltaTone === "negative"
        ? "down"
        : "flat";

  return { direction, text: metric.trend };
}

/**
 * 4-column responsive KPI strip for Module 04 (ESG & Sustainability)
 * rendering ESG_KPIS via glassmorphic KpiCard surfaces and clay icon badges.
 */
export function EsgKpiStrip({ kpis = ESG_KPIS, className }: EsgKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="ESG and sustainability key performance indicators">
      <div className={gridClasses}>
        {kpis.map((metric) => (
          <KpiCard
            key={metric.id}
            label={metric.label}
            value={metric.value}
            unit={metric.unit}
            subtext={metric.subtext}
            trend={toKpiTrend(metric)}
            accent={metric.accent}
            icon={KPI_ICON_MAP[metric.id] ?? <Leaf className="h-4 w-4" />}
            className="h-full"
          />
        ))}
      </div>
    </section>
  );
}

export default EsgKpiStrip;
