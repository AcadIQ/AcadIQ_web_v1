"use client";

import type {
  OutputMixSegment,
  ResearchOutputCategoryItem,
  ResearchSignalItem,
} from "@/data/researchMock";
import type { KpiMetric } from "@/types/institutional";
import { OutputMixCard } from "./OutputMixCard";
import { ResearchKpiStrip } from "./ResearchKpiStrip";
import { ResearchOutputCard } from "./ResearchOutputCard";
import { ResearchSignalsCard } from "./ResearchSignalsCard";

export interface ResearchInnovationViewProps {
  kpis?: KpiMetric[];
  categories?: ResearchOutputCategoryItem[];
  signals?: ResearchSignalItem[];
  segments?: OutputMixSegment[];
  totalPublications?: number;
  className?: string;
}

/**
 * Module 05 (Research & Innovation) composite dashboard layout combining the
 * 4-column Research KPI strip with a 12-column grid pairing Research Output by
 * Category on the left and Research Signals + Output Mix on the right.
 */
export function ResearchInnovationView({
  kpis,
  categories,
  signals,
  segments,
  totalPublications,
  className,
}: ResearchInnovationViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <ResearchKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <ResearchOutputCard categories={categories} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <ResearchSignalsCard signals={signals} />
          <OutputMixCard
            segments={segments}
            totalPublications={totalPublications}
          />
        </div>
      </div>
    </div>
  );
}

export default ResearchInnovationView;
