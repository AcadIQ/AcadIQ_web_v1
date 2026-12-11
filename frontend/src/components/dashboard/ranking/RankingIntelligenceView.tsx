"use client";

import {
  type CompositeContributionSegment,
  type NirfPillarItem,
  type RankingInsightItem,
} from "@/data/rankingMock";
import { useSyncedRankingData } from "@/lib/admin/controlStore";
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
  kpis,
  pillars,
  insights,
  segments,
  className,
}: RankingIntelligenceViewProps) {
  const synced = useSyncedRankingData();
  const effectiveKpis = kpis ?? synced.kpis;
  const effectivePillars = pillars ?? synced.pillars;
  const effectiveInsights = insights ?? synced.insights;
  const effectiveSegments = segments ?? synced.compositeContribution;

  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <RankingKpiStrip kpis={effectiveKpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <NirfPillarReadinessCard items={effectivePillars} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <RankingInsightsCard insights={effectiveInsights} />
          <CompositeContributionCard segments={effectiveSegments} />
        </div>
      </div>
    </div>
  );
}

export default RankingIntelligenceView;
