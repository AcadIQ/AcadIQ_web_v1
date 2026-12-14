"use client";

import type {
  QualitySignalItem,
  SemesterResultTrendItem,
} from "@/data/examinationMock";
import type { KpiMetric } from "@/types/institutional";
import { ExaminationKpiStrip } from "./ExaminationKpiStrip";
import { QualitySignalsCard } from "./QualitySignalsCard";
import { ResultTrendCard } from "./ResultTrendCard";

export interface ExaminationQualityViewProps {
  kpis?: KpiMetric[];
  trends?: SemesterResultTrendItem[];
  signals?: QualitySignalItem[];
  className?: string;
}

/**
 * Module 09 (Examination & Academic Quality) composite dashboard layout combining
 * the 4-column Examination KPI strip with a 12-column grid pairing Result Trend
 * by Semester on the left and Quality Signals on the right.
 */
export function ExaminationQualityView({
  kpis,
  trends,
  signals,
  className,
}: ExaminationQualityViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <ExaminationKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <ResultTrendCard trends={trends} />
        </div>

        <div className="lg:col-span-5">
          <QualitySignalsCard signals={signals} />
        </div>
      </div>
    </div>
  );
}

export default ExaminationQualityView;
