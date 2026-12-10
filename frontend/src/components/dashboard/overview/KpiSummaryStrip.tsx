"use client";

import { useMemo, type ReactNode } from "react";
import {
  AlertCircle,
  Gauge,
  Layers,
  LayoutGrid,
  ShieldCheck,
} from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import type { DeltaTone, KpiMetric } from "@/types/institutional";

export interface KpiSummaryStripProps {
  kpis: KpiMetric[];
  className?: string;
}

const DELTA_DIRECTION_MAP: Record<DeltaTone, KpiTrend["direction"]> = {
  positive: "up",
  negative: "down",
  neutral: "flat",
};

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "overall-readiness": <Gauge className="h-4 w-4" />,
  "frameworks-tracked": <Layers className="h-4 w-4" />,
  "open-gaps": <AlertCircle className="h-4 w-4" />,
  "data-confidence": <ShieldCheck className="h-4 w-4" />,
  "modules-live": <LayoutGrid className="h-4 w-4" />,
};

function stripLeadingIndicator(value: string): string {
  return value.replace(/^[▲▼]\s*/, "").trim();
}

/**
 * Responsive 5-card institutional KPI summary strip for Module 01 Overview.
 */
export function KpiSummaryStrip({ kpis, className }: KpiSummaryStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const kpiCards = useMemo(
    () =>
      kpis.map((metric) => {
        const rawTrendSource = metric.trend ?? metric.delta;
        const cleanedTrendText = rawTrendSource
          ? stripLeadingIndicator(rawTrendSource)
          : "";

        const trend: KpiTrend | undefined =
          metric.deltaTone && cleanedTrendText
            ? {
                direction: DELTA_DIRECTION_MAP[metric.deltaTone],
                text: cleanedTrendText,
              }
            : undefined;

        const trimmedSubtext = metric.subtext?.trim();
        const normalizedSubtext = trimmedSubtext
          ? stripLeadingIndicator(trimmedSubtext)
          : "";

        const isDuplicateOfTrend =
          Boolean(trimmedSubtext) &&
          Boolean(rawTrendSource) &&
          (trimmedSubtext === rawTrendSource?.trim() ||
            normalizedSubtext === cleanedTrendText);

        const subtext =
          trimmedSubtext && !isDuplicateOfTrend ? trimmedSubtext : undefined;

        return {
          id: metric.id,
          label: metric.label,
          value: metric.value,
          unit: metric.unit,
          trend,
          subtext,
          accent: metric.accent,
          icon: KPI_ICON_MAP[metric.id],
        };
      }),
    [kpis],
  );

  return (
    <section aria-label="Institutional key performance indicators">
      <div className={gridClasses}>
        {kpiCards.map((card) => (
          <KpiCard
            key={card.id}
            label={card.label}
            value={card.value}
            unit={card.unit}
            trend={card.trend}
            subtext={card.subtext}
            accent={card.accent}
            icon={card.icon}
            className="h-full"
          />
        ))}
      </div>
    </section>
  );
}

export default KpiSummaryStrip;
