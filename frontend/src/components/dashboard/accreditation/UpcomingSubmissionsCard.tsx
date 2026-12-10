"use client";

import { CalendarClock, Clock } from "lucide-react";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  UPCOMING_SUBMISSIONS,
  type UpcomingSubmissionItem,
} from "@/data/accreditationMock";

export interface UpcomingSubmissionsCardProps {
  submissions?: UpcomingSubmissionItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

/**
 * Glassmorphic statutory submission calendar table tracking AQAR 2025-26,
 * NAAC SSR, and NBA (CS Dept) filing windows and readiness states.
 */
export function UpcomingSubmissionsCard({
  submissions = UPCOMING_SUBMISSIONS,
  className,
}: UpcomingSubmissionsCardProps) {
  return (
    <section
      aria-label="Upcoming accreditation submissions"
      className={[
        "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="h-[3px] w-full bg-[#154CB3]" aria-hidden="true" />

      <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#154CB3] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <CalendarClock className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Upcoming Submissions
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Statutory filing calendar &amp; peer-review deadlines
            </p>
          </div>
        </div>

        <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums shrink-0">
          {submissions.length} cycles
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]/80">
              <th
                scope="col"
                className="px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Framework
              </th>
              <th
                scope="col"
                className="px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Status
              </th>
              <th
                scope="col"
                className="px-5 py-2.5 text-right text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Due Window
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0]">
            {submissions.map((item) => (
              <tr
                key={item.id}
                className="transition-colors hover:bg-[#F8FAFC]/80"
              >
                <td className="px-5 py-3.5 text-sm font-semibold text-[#0F172A] whitespace-nowrap">
                  {item.framework}
                </td>
                <td className="px-4 py-3.5 whitespace-nowrap">
                  <StatusBadge
                    status={item.status}
                    label={item.statusLabel}
                    className={CLAY_SHADOW}
                  />
                </td>
                <td className="px-5 py-3.5 text-right whitespace-nowrap">
                  <span className="inline-flex items-center justify-end gap-1.5 text-xs font-semibold text-[#011F7B] tabular-nums">
                    <Clock
                      className="h-3.5 w-3.5 text-[#154CB3]"
                      aria-hidden="true"
                    />
                    {item.due}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default UpcomingSubmissionsCard;
