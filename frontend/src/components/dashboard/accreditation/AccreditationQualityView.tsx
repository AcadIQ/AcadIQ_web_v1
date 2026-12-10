"use client";

import type { ReactNode } from "react";
import {
  CalendarClock,
  CheckCircle2,
  FileWarning,
  Layers,
} from "lucide-react";
import { KpiCard } from "@/components/ui/KpiCard";
import {
  ACCREDITATION_GAP_ALERTS,
  ACCREDITATION_KPIS,
  NAAC_CRITERIA_ITEMS,
  UPCOMING_SUBMISSIONS,
  type AccreditationGapAlert,
  type NaacCriterionItem,
  type UpcomingSubmissionItem,
} from "@/data/accreditationMock";
import type { KpiMetric } from "@/types/institutional";
import { GapAlertsCard } from "./GapAlertsCard";
import { NaacCriteriaStatusCard } from "./NaacCriteriaStatusCard";
import { UpcomingSubmissionsCard } from "./UpcomingSubmissionsCard";

export interface AccreditationQualityViewProps {
  kpis?: KpiMetric[];
  criteriaItems?: NaacCriterionItem[];
  gapAlerts?: AccreditationGapAlert[];
  upcomingSubmissions?: UpcomingSubmissionItem[];
  className?: string;
}

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "frameworks-managed": <Layers className="h-4 w-4" />,
  "criteria-on-track": <CheckCircle2 className="h-4 w-4" />,
  "evidence-pending": <FileWarning className="h-4 w-4" />,
  "next-submission": <CalendarClock className="h-4 w-4" />,
};

/**
 * Module 02 Accreditation & Quality composite workspace assembling the 4-card
 * KPI strip and a 12-column grid pairing NAAC Criteria Status on the left with
 * Gap Alerts and Upcoming Submissions on the right.
 */
export function AccreditationQualityView({
  kpis = ACCREDITATION_KPIS,
  criteriaItems = NAAC_CRITERIA_ITEMS,
  gapAlerts = ACCREDITATION_GAP_ALERTS,
  upcomingSubmissions = UPCOMING_SUBMISSIONS,
  className,
}: AccreditationQualityViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <section aria-label="Accreditation key performance indicators">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {kpis.map((metric) => (
            <KpiCard
              key={metric.id}
              label={metric.label}
              value={metric.value}
              unit={metric.unit}
              subtext={metric.subtext}
              accent={metric.accent}
              icon={KPI_ICON_MAP[metric.id]}
              className="h-full bg-white/75 backdrop-blur-md border-white/80 shadow-[0_8px_28px_rgba(1,31,123,0.06)]"
            />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <NaacCriteriaStatusCard items={criteriaItems} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <GapAlertsCard alerts={gapAlerts} />
          <UpcomingSubmissionsCard submissions={upcomingSubmissions} />
        </div>
      </div>
    </div>
  );
}

export default AccreditationQualityView;
