"use client";

import type { ReactNode } from "react";
import {
  CalendarClock,
  CheckCircle2,
  FileWarning,
  Layers,
} from "lucide-react";
import { ACCREDITATION_KPIS } from "@/data/accreditationMock";
import type { KpiAccent, KpiMetric } from "@/types/institutional";

export interface AccreditationKpiStripProps {
  kpis?: KpiMetric[];
  className?: string;
}

const ACCENT_BAR_CLASSES: Record<KpiAccent, string> = {
  primary: "bg-[#011F7B]",
  blue: "bg-[#154CB3]",
  gold: "bg-[#FFBA09]",
};

const CLAY_ICON_PILL_CLASSES: Record<KpiAccent, string> = {
  primary:
    "bg-gradient-to-br from-[#011F7B]/12 to-[#011F7B]/5 text-[#011F7B] border border-[#011F7B]/15",
  blue: "bg-gradient-to-br from-[#154CB3]/14 to-[#154CB3]/5 text-[#154CB3] border border-[#154CB3]/15",
  gold: "bg-gradient-to-br from-[#FFBA09]/30 to-[#FFBA09]/12 text-[#011F7B] border border-[#FFBA09]/50",
};

const KPI_ICON_MAP: Record<string, ReactNode> = {
  "frameworks-managed": <Layers className="h-4 w-4" />,
  "criteria-on-track": <CheckCircle2 className="h-4 w-4" />,
  "evidence-pending": <FileWarning className="h-4 w-4" />,
  "next-submission": <CalendarClock className="h-4 w-4" />,
};

/**
 * 4-column glassmorphic KPI strip for the Accreditation workspace,
 * pairing top brand accent bars with soft 3D claymorphic icon pills.
 */
export function AccreditationKpiStrip({
  kpis = ACCREDITATION_KPIS,
  className,
}: AccreditationKpiStripProps) {
  const gridClasses = [
    "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <section aria-label="Accreditation key performance indicators">
      <div className={gridClasses}>
        {kpis.map((metric) => {
          const icon = KPI_ICON_MAP[metric.id] ?? (
            <Layers className="h-4 w-4" />
          );
          const isGold = metric.accent === "gold";
          const isPrimary = metric.accent === "primary";

          return (
            <article
              key={metric.id}
              className="group relative flex flex-col overflow-hidden rounded-xl bg-white/75 backdrop-blur-md border border-white/80 shadow-[0_8px_28px_rgba(1,31,123,0.06)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_32px_rgba(1,31,123,0.10)]"
            >
              <div
                className={`h-[3px] w-full shrink-0 ${ACCENT_BAR_CLASSES[metric.accent]}`}
                aria-hidden="true"
              />

              <div className="flex flex-1 flex-col gap-3 p-5">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B] leading-snug">
                    {metric.label}
                  </p>
                  <span
                    className={[
                      "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl",
                      "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]",
                      CLAY_ICON_PILL_CLASSES[metric.accent],
                    ].join(" ")}
                    aria-hidden="true"
                  >
                    {icon}
                  </span>
                </div>

                <div className="flex items-baseline flex-wrap gap-x-1.5">
                  <span
                    className={`text-2xl sm:text-3xl font-bold tracking-tight tabular-nums ${
                      isPrimary ? "text-[#011F7B]" : "text-[#0F172A]"
                    }`}
                  >
                    {metric.value}
                  </span>
                  {metric.unit && (
                    <span className="text-sm font-semibold text-[#64748B] tabular-nums">
                      {metric.unit}
                    </span>
                  )}
                </div>

                {metric.subtext && (
                  <div className="mt-auto pt-2 border-t border-[#E2E8F0]/80 flex items-center justify-between gap-2">
                    <span
                      className={
                        isGold
                          ? "inline-flex items-center rounded-full border border-[#FFBA09]/55 bg-[#FFBA09]/18 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]"
                          : "text-xs font-medium text-[#64748B]"
                      }
                    >
                      {metric.subtext}
                    </span>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default AccreditationKpiStrip;
