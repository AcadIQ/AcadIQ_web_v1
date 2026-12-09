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

function stripLeadingIndicator(value: string): string {
  return value.replace(/^[▲▼]\s*/, "").trim();
}

/**
 * Responsive 5-card institutional KPI summary strip for Module 01 Overview.
 */
export function KpiSummaryStrip({ kpis, className }: KpiSummaryStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Institutional key performance indicators">
      <div className={gridClasses}>
        {kpis.map((metric) => {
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

          return (
            <KpiCard
              key={metric.id}
              label={metric.label}
              value={metric.value}
              unit={metric.unit}
              trend={trend}
              subtext={subtext}
              accent={metric.accent}
            />
          );
        })}
      </div>
    </section>
  );
}

export default KpiSummaryStrip;
