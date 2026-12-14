"use client";

import { Compass } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  INDUSTRY_WATCHLIST,
  type IndustryWatchlistItem,
} from "@/data/curriculumMock";

export interface IndustryWatchlistCardProps {
  watchlist?: IndustryWatchlistItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

/**
 * Glassmorphic Industry-Relevance Watchlist card rendering a clean semantic
 * table of programmes, identified skill gap areas, and priority StatusBadges.
 */
export function IndustryWatchlistCard({
  watchlist = INDUSTRY_WATCHLIST,
  className,
}: IndustryWatchlistCardProps) {
  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <Compass className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Industry-Relevance Watchlist
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Programmes flagged for placement-sector skill gaps
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums shrink-0 ${CLAY_SHADOW}`}
        >
          {watchlist.length} programmes
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]/80">
              <th
                scope="col"
                className="px-6 py-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Programme
              </th>
              <th
                scope="col"
                className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Gap Area
              </th>
              <th
                scope="col"
                className="px-6 py-2.5 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Priority
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {watchlist.map((item) => (
              <tr
                key={item.id}
                className="transition-colors hover:bg-[#F8FAFC]/80"
              >
                <td className="px-6 py-3.5 text-sm font-semibold text-[#0F172A] whitespace-nowrap">
                  {item.programme}
                </td>
                <td className="px-4 py-3.5 text-xs font-medium text-[#64748B] whitespace-nowrap">
                  {item.gapArea}
                </td>
                <td className="px-6 py-3.5 text-right whitespace-nowrap">
                  <StatusBadge
                    status={item.status}
                    label={item.priorityLabel}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export default IndustryWatchlistCard;
