"use client";

import {
  ESG_KPIS,
  ESG_PILLARS,
  SDG_COVERAGE_ROWS,
  SUSTAINABILITY_NOTES,
  type EsgPillarItem,
  type SdgCoverageRow,
  type SustainabilityNoteItem,
} from "@/data/esgMock";
import type { KpiMetric } from "@/types/institutional";
import { EsgKpiStrip } from "./EsgKpiStrip";
import { EsgPillarsCard } from "./EsgPillarsCard";
import { SdgCoverageCard } from "./SdgCoverageCard";
import { SustainabilityNotesCard } from "./SustainabilityNotesCard";

export interface EsgSustainabilityViewProps {
  kpis?: KpiMetric[];
  pillars?: EsgPillarItem[];
  notes?: SustainabilityNoteItem[];
  sdgRows?: SdgCoverageRow[];
  className?: string;
}

/**
 * Module 04 (ESG & Sustainability) composite dashboard layout combining
 * the 4-column ESG KPI strip with a 12-column grid pairing ESG Pillars on the
 * left and Sustainability Notes + SDG Coverage Snapshot on the right.
 */
export function EsgSustainabilityView({
  kpis = ESG_KPIS,
  pillars = ESG_PILLARS,
  notes = SUSTAINABILITY_NOTES,
  sdgRows = SDG_COVERAGE_ROWS,
  className,
}: EsgSustainabilityViewProps) {
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <EsgKpiStrip kpis={kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <EsgPillarsCard pillars={pillars} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <SustainabilityNotesCard notes={notes} />
          <SdgCoverageCard rows={sdgRows} />
        </div>
      </div>
    </div>
  );
}

export default EsgSustainabilityView;
