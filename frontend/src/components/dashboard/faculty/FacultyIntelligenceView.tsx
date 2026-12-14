"use client";

import type {
  FacultyProductivitySegment,
  FacultyQualificationBand,
  FacultySignalItem,
} from "@/data/facultyMock";
import type { KpiMetric } from "@/types/institutional";
import { FacultyKpiStrip } from "./FacultyKpiStrip";
import { FacultyProductivityCard } from "./FacultyProductivityCard";
import { FacultyQualificationCard } from "./FacultyQualificationCard";
import { FacultySignalsCard } from "./FacultySignalsCard";

export interface FacultyIntelligenceViewProps {
  kpis?: KpiMetric[];
  bands?: FacultyQualificationBand[];
  signals?: FacultySignalItem[];
  segments?: FacultyProductivitySegment[];
  className?: string;
}

/**
 * Module 07 (Faculty Intelligence) composite dashboard layout combining the
 * 4-column Faculty KPI strip with a 12-column grid pairing Faculty Strength by
 * Qualification Band on the left and Faculty Signals + Productivity Mix on the right.
 */
export function FacultyIntelligenceView({
  kpis,
  bands,
  signals,
  segments,
  className,
}: FacultyIntelligenceViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <FacultyKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <FacultyQualificationCard bands={bands} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <FacultySignalsCard signals={signals} />
          <FacultyProductivityCard segments={segments} />
        </div>
      </div>
    </div>
  );
}

export default FacultyIntelligenceView;
