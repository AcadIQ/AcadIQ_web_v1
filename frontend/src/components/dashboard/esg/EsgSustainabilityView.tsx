"use client";

import {
  type EsgPillarItem,
  type SdgCoverageRow,
  type SustainabilityNoteItem,
} from "@/data/esgMock";
import { useSyncedEsgData } from "@/lib/admin/controlStore";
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
  kpis,
  pillars,
  notes,
  sdgRows,
  className,
}: EsgSustainabilityViewProps) {
  const synced = useSyncedEsgData();
  const effectiveKpis = kpis ?? synced.kpis;
  const effectivePillars = pillars ?? synced.pillars;
  const effectiveNotes = notes ?? synced.notes;
  const effectiveSdgRows = sdgRows ?? synced.sdgCoverage;

  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <EsgKpiStrip kpis={effectiveKpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7">
          <EsgPillarsCard pillars={effectivePillars} />
        </div>

        <div className="lg:col-span-5 flex flex-col gap-6">
          <SustainabilityNotesCard notes={effectiveNotes} />
          <SdgCoverageCard rows={effectiveSdgRows} />
        </div>
      </div>
    </div>
  );
}

export default EsgSustainabilityView;
