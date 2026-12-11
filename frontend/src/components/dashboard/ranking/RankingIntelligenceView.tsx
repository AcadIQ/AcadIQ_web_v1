"use client";

import {
  COMPOSITE_CONTRIBUTION,
  NIRF_PILLARS,
  RANKING_INSIGHTS,
  RANKING_KPIS,
  type CompositeContributionSegment,
  type NirfPillarItem,
  type RankingInsightItem,
} from "@/data/rankingMock";
import type { KpiMetric } from "@/types/institutional";
import { CompositeContributionCard } from "./CompositeContributionCard";
import { NirfPillarReadinessCard } from "./NirfPillarReadinessCard";
import { RankingInsightsCard } from "./RankingInsightsCard";
import { RankingKpiStrip } from "./RankingKpiStrip";

export interface RankingIntelligenceViewProps {
  kpis?: KpiMetric[];
  pillars?: NirfPillarItem[];
  insights?: RankingInsightItem[];
  segments?: CompositeContributionSegment[];
  className?: string;
}

/**
 * Module 03 (Ranking Intelligence) composite workspace assembling the 4-card
 * KPI strip and a 12-column grid pairing NIRF Pillar Readiness on the left
 * with Ranking Insights and Composite Contribution on the right.
 */
export function RankingIntelligenceView({
  kpis = RANKING_KPIS,
  pillars = NIRF_PILLARS,
  insights = RANKING_INSIGHTS,
  segments = COMPOSITE_CONTRIBUTION,
  className,
}: RankingIntelligenceViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <RankingKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <NirfPillarReadinessCard items={pillars} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <RankingInsightsCard insights={insights} />
          <CompositeContributionCard segments={segments} />
        </div>
      </div>
    </div>
  );
}

export default RankingIntelligenceView;
