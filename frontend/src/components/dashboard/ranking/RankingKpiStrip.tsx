"use client";

import type { ReactNode } from "react";
import { CheckCircle2, Eye, TrendingUp, Trophy } from "lucide-react";
import { KpiCard, type KpiTrend } from "@/components/ui/KpiCard";
import { RANKING_KPIS } from "@/data/rankingMock";
import type { DeltaTone, KpiMetric } from "@/types/institutional";

export interface RankingKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "nirf-composite": <Trophy className="h-4 w-4" />,
  "pillars-on-track": <CheckCircle2 className="h-4 w-4" />,
  "peer-percentile": <TrendingUp className="h-4 w-4" />,
  "perception-score": <Eye className="h-4 w-4" />,
};

const DELTA_TO_DIRECTION: Record<DeltaTone, KpiTrend["direction"]> = {
  positive: "up",
  negative: "down",
  neutral: "flat",
};

/**
 * 4-column responsive KPI strip for Module 03 (Ranking Intelligence),
 * rendering institutional NIRF composite and pillar metrics with KpiCard.
 */
export function RankingKpiStrip({
  kpis = RANKING_KPIS,
  className,
}: RankingKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Ranking intelligence key performance indicators">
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
              icon={KPI_ICON_MAP[metric.id] ?? <Trophy className="h-4 w-4" />}
              className="h-full"
            />
          );
        })}
      </div>
    </section>
  );
}

export default RankingKpiStrip;
