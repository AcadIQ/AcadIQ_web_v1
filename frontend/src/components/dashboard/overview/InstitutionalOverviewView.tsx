"use client";

import Link from "next/link";
import { ArrowRight, Clock, FileCheck2 } from "lucide-react";
import { KpiSummaryStrip } from "./KpiSummaryStrip";
import { FrameworkReadinessCard } from "./FrameworkReadinessCard";
import { KeyObservationsCard } from "./KeyObservationsCard";
import { DataConfidenceMixCard } from "./DataConfidenceMixCard";
import { useSyncedOverviewData } from "@/lib/admin/controlStore";
import type { InstitutionalOverviewPayload } from "@/types/institutional";

export interface InstitutionalOverviewViewProps {
  data: InstitutionalOverviewPayload;
  className?: string;
}

function formatUpdatedTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return `${new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date)} UTC`;
}

/**
 * Module 01 Institutional Overview composite layout assembling the KPI summary
 * strip, framework readiness posture, key observations, and data confidence mix.
 */
export function InstitutionalOverviewView({
  data,
  className,
}: InstitutionalOverviewViewProps) {
  const liveData = useSyncedOverviewData(data);
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 text-xs text-[#64748B] shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="font-semibold text-[#0F172A]">
            {liveData.institutionName}
          </span>
          <span className="inline-flex items-center rounded-md border border-[#154CB3]/20 bg-[#011F7B]/6 px-2 py-0.5 font-semibold text-[#011F7B] tabular-nums">
            {liveData.reportingCycle}
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-[#011F7B]">
            <span
              className="h-1.5 w-1.5 rounded-full bg-[#FFBA09]"
              aria-hidden="true"
            />
            {liveData.dataLayerStatus}
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-[#E2E8F0]">
            |
          </span>
          <span className="inline-flex items-center gap-1.5 tabular-nums text-[#64748B]">
            <Clock className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
            Last synced {formatUpdatedTimestamp(liveData.lastUpdated)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/report-factory"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
          >
            <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
            Report Factory
          </Link>
          <Link
            href="/dashboard/accreditation-quality"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFBA09] px-3 py-1.5 text-xs font-bold text-[#011F7B] shadow-xs transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#011F7B]"
          >
            Review Open Gaps
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      <KpiSummaryStrip kpis={liveData.kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7">
          <FrameworkReadinessCard
            items={liveData.frameworkReadiness}
            className="h-full flex flex-col"
          />
        </div>

        <div className="lg:col-span-5">
          <DataConfidenceMixCard
            segments={liveData.dataConfidenceMix}
            className="h-full flex flex-col"
          />
        </div>
      </div>

      <KeyObservationsCard observations={liveData.keyObservations} />
    </div>
  );
}

export default InstitutionalOverviewView;
