import { KpiSummaryStrip } from "./KpiSummaryStrip";
import { FrameworkReadinessCard } from "./FrameworkReadinessCard";
import { KeyObservationsCard } from "./KeyObservationsCard";
import { DataConfidenceMixCard } from "./DataConfidenceMixCard";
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
  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapperClasses}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-2.5 text-xs text-[#64748B]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-[#0F172A]">
            {data.institutionName}
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1]">
            &bull;
          </span>
          <span className="tabular-nums">{data.reportingCycle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-medium text-[#011F7B]">
            <span
              className="h-1.5 w-1.5 rounded-full bg-[#FFBA09]"
              aria-hidden="true"
            />
            {data.dataLayerStatus}
          </span>
          <span aria-hidden="true" className="text-[#CBD5E1]">
            |
          </span>
          <span className="tabular-nums">
            Last synced {formatUpdatedTimestamp(data.lastUpdated)}
          </span>
        </div>
      </div>

      <KpiSummaryStrip kpis={data.kpis} />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="lg:col-span-7">
          <FrameworkReadinessCard
            items={data.frameworkReadiness}
            className="h-full flex flex-col"
          />
        </div>

        <div className="lg:col-span-5">
          <DataConfidenceMixCard
            segments={data.dataConfidenceMix}
            className="h-full flex flex-col"
          />
        </div>
      </div>

      <KeyObservationsCard observations={data.keyObservations} />
    </div>
  );
}

export default InstitutionalOverviewView;
