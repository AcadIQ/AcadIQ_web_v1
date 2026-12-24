"use client";

import {
  EMPLOYABILITY_SIGNALS,
  PLACEMENT_FUNNEL_STAGES,
  PLACEMENT_KPIS,
  type EmployabilitySignalItem,
  type PlacementFunnelStageItem,
} from "@/data/placementMock";
import type { KpiMetric } from "@/types/institutional";
import { EmployabilitySignalsCard } from "./EmployabilitySignalsCard";
import { PlacementFunnelCard } from "./PlacementFunnelCard";
import { PlacementKpiStrip } from "./PlacementKpiStrip";

export interface PlacementEmployabilityViewProps {
  kpis?: KpiMetric[];
  stages?: PlacementFunnelStageItem[];
  signals?: EmployabilitySignalItem[];
  className?: string;
}

/**
 * Module 10 (Placement & Employability) composite dashboard layout combining
 * the 4-column Placement KPI strip with a 12-column grid pairing the Placement
 * Funnel on the left and Employability Signals on the right.
 */
export function PlacementEmployabilityView({
  kpis = PLACEMENT_KPIS,
  stages = PLACEMENT_FUNNEL_STAGES,
  signals = EMPLOYABILITY_SIGNALS,
  className,
}: PlacementEmployabilityViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <PlacementKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <PlacementFunnelCard stages={stages} />
        </div>

        <div className="lg:col-span-5">
          <EmployabilitySignalsCard signals={signals} />
        </div>
      </div>
    </div>
  );
}

export default PlacementEmployabilityView;
