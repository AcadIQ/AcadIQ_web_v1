"use client";

import { Globe2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { SDG_COVERAGE_ROWS, type SdgCoverageRow } from "@/data/esgMock";

export interface SdgCoverageCardProps {
  rows?: SdgCoverageRow[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

/**
 * Semantic table snapshot of UN SDG coverage across institutional activities.
 */
export function SdgCoverageCard({
  rows = SDG_COVERAGE_ROWS,
  className,
}: SdgCoverageCardProps) {
  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <Globe2 className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              SDG Coverage Snapshot
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Priority Sustainable Development Goals alignment
            </p>
          </div>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]/80">
              <th
                scope="col"
                className="px-6 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                SDG
              </th>
              <th
                scope="col"
                className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Focus Area
              </th>
              <th
                scope="col"
                className="px-6 py-3 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Coverage
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {rows.map((row) => (
              <tr
                key={row.id}
                className="transition-colors hover:bg-[#F8FAFC]/70"
              >
                <td className="px-6 py-3.5 text-xs font-semibold text-[#011F7B] tabular-nums whitespace-nowrap">
                  {row.sdg}
                </td>
                <td className="px-4 py-3.5 text-xs sm:text-[13px] font-medium text-[#0F172A]">
                  {row.focusArea}
                </td>
                <td className="px-6 py-3.5 text-right whitespace-nowrap">
                  <StatusBadge status={row.status} label={row.statusLabel} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export default SdgCoverageCard;
