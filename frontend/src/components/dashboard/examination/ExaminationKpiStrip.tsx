"use client";

import type { ReactNode } from "react";
import {
  AlertTriangle,
  FileCheck2,
  GraduationCap,
  Target,
} from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { EXAMINATION_KPIS } from "@/data/examinationMock";
import type { KpiMetric } from "@/types/institutional";

export interface ExaminationKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "avg-pass-rate": <GraduationCap className="h-4 w-4" />,
  "co-po-attainment": <Target className="h-4 w-4" />,
  "anomaly-flags": <AlertTriangle className="h-4 w-4" />,
  "result-backlog": <FileCheck2 className="h-4 w-4" />,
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
 * 4-column responsive KPI strip for Module 09 (Examination & Academic Quality)
 * rendering EXAMINATION_KPIS via glassmorphic KpiCard surfaces and clay icon badges.
 */
export function ExaminationKpiStrip({
  kpis = EXAMINATION_KPIS,
  className,
}: ExaminationKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Examination and academic quality key performance indicators">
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
              KPI_ICON_MAP[metric.id] ?? <GraduationCap className="h-4 w-4" />
            }
            className="h-full"
          />
        ))}
      </div>
    </section>
  );
}

export default ExaminationKpiStrip;
