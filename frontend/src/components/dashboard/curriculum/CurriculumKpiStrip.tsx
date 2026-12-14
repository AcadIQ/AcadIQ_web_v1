"use client";

import type { ReactNode } from "react";
import {
  AlertTriangle,
  BookOpenCheck,
  Briefcase,
  Layers,
} from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { CURRICULUM_KPIS } from "@/data/curriculumMock";
import type { KpiMetric } from "@/types/institutional";

export interface CurriculumKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "courses-mapped": <BookOpenCheck className="h-4 w-4" />,
  "industry-aligned": <Briefcase className="h-4 w-4" />,
  "skill-gaps": <AlertTriangle className="h-4 w-4" />,
  "co-po-mapping": <Layers className="h-4 w-4" />,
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
 * 4-column responsive KPI strip for Module 08 (Curriculum Intelligence)
 * rendering CURRICULUM_KPIS via glassmorphic KpiCard surfaces and clay icon badges.
 */
export function CurriculumKpiStrip({
  kpis = CURRICULUM_KPIS,
  className,
}: CurriculumKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Curriculum intelligence key performance indicators">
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
            icon={
              KPI_ICON_MAP[metric.id] ?? <BookOpenCheck className="h-4 w-4" />
            }
            className="h-full"
          />
        ))}
      </div>
    </section>
  );
}

export default CurriculumKpiStrip;
