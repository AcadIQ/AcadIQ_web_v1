"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Clock, FileCheck2 } from "lucide-react";
import { KpiSummaryStrip } from "./KpiSummaryStrip";
import { FrameworkReadinessCard } from "./FrameworkReadinessCard";
import { KeyObservationsCard } from "./KeyObservationsCard";
import { DataConfidenceMixCard } from "./DataConfidenceMixCard";
import { DataSubmissionPanel } from "./DataSubmissionPanel";
import { useSyncedOverviewData } from "@/lib/admin/controlStore";
import {
  fetchOverviewFromApi,
  getApiBaseUrl,
  type OverviewApiStatus,
} from "@/lib/api/overview";
import { getSupabaseAccessToken } from "@/lib/supabase/client";
import type { InstitutionalOverviewPayload } from "@/types/institutional";

export interface InstitutionalOverviewViewProps {
  data: InstitutionalOverviewPayload;
  className?: string;
}

const UPDATED_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

function formatUpdatedTimestamp(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }

  return `${UPDATED_TIMESTAMP_FORMATTER.format(date)} UTC`;
}

/**
 * Module 01 Institutional Overview composite layout assembling the KPI summary
 * strip, framework readiness posture, key observations, and data confidence mix.
 */
export function InstitutionalOverviewView({
  data,
  className,
}: InstitutionalOverviewViewProps) {
  const [apiOverview, setApiOverview] =
    useState<InstitutionalOverviewPayload | null>(null);
  const [apiStatus, setApiStatus] = useState<OverviewApiStatus>("mock_offline");

  useEffect(() => {
    const baseUrl = getApiBaseUrl();
    if (!baseUrl) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      if (!token || cancelled) {
        return;
      }

      const result = await fetchOverviewFromApi(token);
      if (cancelled) {
        return;
      }

      setApiStatus(result.apiStatus);
      if (result.apiStatus === "live") {
        setApiOverview(result.data);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const liveData = useSyncedOverviewData(apiOverview ?? data);
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      {(apiStatus === "unauthorized" || apiStatus === "forbidden") && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FFBA09]/65 bg-[#FFBA09]/15 px-4 py-2.5 text-xs font-medium text-[#0F172A]"
        >
          <span>
            {apiStatus === "unauthorized"
              ? "Your session is not authorized for the live Go API. Showing baseline preview data."
              : "Your current role does not have access to this tenant overview endpoint."}
          </span>
          <Link
            href="/login"
            className="font-semibold text-[#011F7B] underline underline-offset-2 hover:text-[#154CB3]"
          >
            Sign In / Switch Account
          </Link>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 text-xs text-[#64748B] shadow-card">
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

      <DataSubmissionPanel />
    </div>
  );
}

export default InstitutionalOverviewView;
