"use client";

import {
  LIFECYCLE_ALERTS,
  STUDENT_FUNNEL_STAGES,
  STUDENT_KPIS,
  type LifecycleAlert,
  type StudentFunnelStage,
} from "@/data/studentMock";
import type { KpiMetric } from "@/types/institutional";
import { LifecycleAlertsCard } from "./LifecycleAlertsCard";
import { StudentKpiStrip } from "./StudentKpiStrip";
import { StudentLifecycleFunnelCard } from "./StudentLifecycleFunnelCard";

export interface StudentIntelligenceViewProps {
  kpis?: KpiMetric[];
  stages?: StudentFunnelStage[];
  alerts?: LifecycleAlert[];
  className?: string;
}

/**
 * Module 06 (Student Intelligence) composite dashboard layout combining
 * the 4-column Student KPI strip with a 12-column grid pairing the Student
 * Lifecycle Funnel on the left and Lifecycle Alerts on the right.
 */
export function StudentIntelligenceView({
  kpis = STUDENT_KPIS,
  stages = STUDENT_FUNNEL_STAGES,
  alerts = LIFECYCLE_ALERTS,
  className,
}: StudentIntelligenceViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <StudentKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <StudentLifecycleFunnelCard stages={stages} />
        </div>

        <div className="lg:col-span-5">
          <LifecycleAlertsCard alerts={alerts} />
        </div>
      </div>
    </div>
  );
}

export default StudentIntelligenceView;
