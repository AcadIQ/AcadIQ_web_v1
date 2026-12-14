"use client";

import type {
  CurriculumDepartmentItem,
  CurriculumSignalItem,
  IndustryWatchlistItem,
} from "@/data/curriculumMock";
import type { KpiMetric } from "@/types/institutional";
import { CurriculumKpiStrip } from "./CurriculumKpiStrip";
import { CurriculumMappingCard } from "./CurriculumMappingCard";
import { CurriculumSignalsCard } from "./CurriculumSignalsCard";
import { IndustryWatchlistCard } from "./IndustryWatchlistCard";

export interface CurriculumIntelligenceViewProps {
  kpis?: KpiMetric[];
  departments?: CurriculumDepartmentItem[];
  signals?: CurriculumSignalItem[];
  watchlist?: IndustryWatchlistItem[];
  className?: string;
}

/**
 * Module 08 (Curriculum Intelligence) composite dashboard layout combining
 * the 4-column Curriculum KPI strip with a 12-column grid pairing Curriculum
 * Mapping Completeness on the left and Curriculum Signals + Industry-Relevance
 * Watchlist on the right.
 */
export function CurriculumIntelligenceView({
  kpis,
  departments,
  signals,
  watchlist,
  className,
}: CurriculumIntelligenceViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <CurriculumKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <CurriculumMappingCard departments={departments} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <CurriculumSignalsCard signals={signals} />
          <IndustryWatchlistCard watchlist={watchlist} />
        </div>
      </div>
    </div>
  );
}

export default CurriculumIntelligenceView;
