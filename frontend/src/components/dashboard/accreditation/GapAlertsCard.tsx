"use client";

import {
  AlertTriangle,
  CheckCircle2,
  OctagonAlert,
  ShieldAlert,
} from "lucide-react";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import {
  ACCREDITATION_GAP_ALERTS,
  type AccreditationGapAlert,
} from "@/data/accreditationMock";
import type { ObservationSeverity } from "@/types/institutional";

export interface GapAlertsCardProps {
  alerts?: AccreditationGapAlert[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const SEVERITY_META: Record<
  ObservationSeverity,
  {
    badgeTone: BadgeTone;
    badgeLabel: string;
    clayClasses: string;
    Icon: typeof AlertTriangle;
  }
> = {
  critical: {
    badgeTone: "at_risk",
    badgeLabel: "Critical",
    clayClasses: "bg-red-50 text-red-700 border-red-200/90",
    Icon: OctagonAlert,
  },
  warning: {
    badgeTone: "watch",
    badgeLabel: "Attention",
    clayClasses: "bg-[#FFBA09]/22 text-[#011F7B] border-[#FFBA09]/65",
    Icon: AlertTriangle,
  },
  positive: {
    badgeTone: "on_track",
    badgeLabel: "Approved",
    clayClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    Icon: CheckCircle2,
  },
};

/**
 * Severity-badged accreditation gap alerts card featuring glassmorphic surface
 * elevation and soft 3D claymorphic severity icon pills.
 */
export function GapAlertsCard({
  alerts = ACCREDITATION_GAP_ALERTS,
  className,
}: GapAlertsCardProps) {
  return (
    <section
      aria-label="Accreditation gap alerts"
      className={[
        "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="h-[3px] w-full bg-[#FFBA09]" aria-hidden="true" />

      <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#FFBA09]/65 bg-[#FFBA09]/20 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <ShieldAlert className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Gap Alerts
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Evidence deficits &amp; IQAC verification signals
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/18 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] tabular-nums shrink-0 ${CLAY_SHADOW}`}
        >
          {alerts.length} alerts
        </span>
      </div>

      <ul className="divide-y divide-[#E2E8F0]">
        {alerts.map((alert) => {
          const meta = SEVERITY_META[alert.severity];
          const SeverityIcon = meta.Icon;

          return (
            <li
              key={alert.id}
              className="px-5 py-4 flex items-start gap-3.5 transition-colors hover:bg-[#F8FAFC]/70"
            >
              <span
                className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${meta.clayClasses} ${CLAY_SHADOW}`}
                aria-hidden="true"
              >
                <SeverityIcon className="h-4 w-4" />
              </span>

              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StatusBadge
                    status={meta.badgeTone}
                    label={meta.badgeLabel}
                    className={CLAY_SHADOW}
                  />
                  <span className="inline-flex items-center rounded-md border border-[#154CB3]/20 bg-[#154CB3]/6 px-2 py-0.5 text-[11px] font-semibold text-[#154CB3]">
                    {alert.tag}
                  </span>
                </div>

                <p className="text-xs sm:text-[13px] text-[#0F172A] leading-relaxed">
                  {alert.message}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default GapAlertsCard;
