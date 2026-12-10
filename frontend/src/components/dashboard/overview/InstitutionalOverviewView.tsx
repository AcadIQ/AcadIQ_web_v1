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

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const GLASS_SURFACE =
  "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)]";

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
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FFBA09]/65 bg-[#FFBA09]/15 backdrop-blur-md px-4 py-2.5 text-xs font-medium text-[#0F172A] shadow-[0_8px_28px_rgba(1,31,123,0.06)]"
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
      <div
        className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs text-[#64748B] ${GLASS_SURFACE}`}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="font-semibold text-[#0F172A]">
            {liveData.institutionName}
          </span>
          <span
            className={`inline-flex items-center rounded-full border border-[#154CB3]/20 bg-[#011F7B]/6 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
          >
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
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#64748B]">
            <Clock className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
            Last synced {formatUpdatedTimestamp(liveData.lastUpdated)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/dashboard/report-factory"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF]/90 px-3.5 py-1.5 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
          >
            <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
            Report Factory
          </Link>
          <Link
            href="/dashboard/accreditation-quality"
            className={`inline-flex items-center gap-1.5 rounded-full bg-[#FFBA09] px-3.5 py-1.5 text-xs font-bold text-[#011F7B] transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#011F7B] ${CLAY_SHADOW}`}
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
