"use client";

import { useState } from "react";
import { PieChart } from "lucide-react";
import { Card } from "@/components/ui/Card";
import type {
  DataConfidenceSegment,
  DataConfidenceSegmentId,
} from "@/types/institutional";

export interface DataConfidenceMixCardProps {
  segments: DataConfidenceSegment[];
  className?: string;
}

const RADIUS = 66;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Custom SVG donut visualization and interactive breakdown legend for
 * institutional data confidence distribution.
 */
export function DataConfidenceMixCard({
  segments,
  className,
}: DataConfidenceMixCardProps) {
  const [hoveredId, setHoveredId] = useState<DataConfidenceSegmentId | null>(
    null,
  );

  const defaultSegment =
    segments.find((segment) => segment.id === "verified") ?? segments[0];

  const activeSegment =
    segments.find((segment) => segment.id === hoveredId) ?? defaultSegment;

  const slices = segments.reduce<
    Array<{
      segment: DataConfidenceSegment;
      dashLength: number;
      offset: number;
    }>
  >((acc, segment) => {
    const previousTotal =
      acc.length > 0
        ? acc[acc.length - 1].offset + acc[acc.length - 1].dashLength
        : 0;
    const clampedPct = Math.max(0, Math.min(100, segment.percentage));
    const dashLength = (clampedPct / 100) * CIRCUMFERENCE;

    acc.push({
      segment,
      dashLength,
      offset: previousTotal,
    });
    return acc;
  }, []);

  return (
    <Card accentColor="primary" className={className}>
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start gap-2.5">
        <span
          className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
          aria-hidden="true"
        >
          <PieChart className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
            Data Confidence Mix
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Verification status across shared institutional data elements
          </p>
        </div>
      </div>

      <div className="p-5 flex flex-col items-center gap-5 my-auto">
        <div className="relative h-44 w-44 flex items-center justify-center">
          <svg
            viewBox="0 0 180 180"
            className="h-full w-full overflow-visible"
            role="img"
            aria-label="Data confidence distribution donut chart"
          >
            <circle
              cx={90}
              cy={90}
              r={RADIUS}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth={18}
            />

            <g transform="rotate(-90 90 90)">
              {slices.map(({ segment, dashLength, offset }) => {
                const isActive = hoveredId === segment.id;
                const isDimmed = hoveredId !== null && !isActive;

                return (
                  <circle
                    key={segment.id}
                    cx={90}
                    cy={90}
                    r={RADIUS}
                    fill="none"
                    stroke={segment.color}
                    strokeWidth={isActive ? 21 : 18}
                    strokeDasharray={`${dashLength} ${CIRCUMFERENCE}`}
                    strokeDashoffset={-offset}
                    strokeLinecap="butt"
                    tabIndex={0}
                    role="button"
                    aria-label={`${segment.label}: ${segment.percentage}%${
                      segment.elementCount !== undefined
                        ? `, ${segment.elementCount} elements`
                        : ""
                    }`}
                    onMouseEnter={() => setHoveredId(segment.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onFocus={() => setHoveredId(segment.id)}
                    onBlur={() => setHoveredId(null)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setHoveredId((prev) =>
                          prev === segment.id ? null : segment.id,
                        );
                      }
                    }}
                    className={[
                      "cursor-pointer transition-all duration-200 focus:outline-none",
                      isDimmed ? "opacity-45" : "opacity-100",
                    ].join(" ")}
                  />
                );
              })}
            </g>
          </svg>

          {activeSegment && (
            <div
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6"
              aria-live="polite"
            >
              <span className="text-3xl font-bold tracking-tight text-[#011F7B] tabular-nums leading-none">
                {activeSegment.percentage}%
              </span>
              <span className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                {activeSegment.label}
              </span>
            </div>
          )}
        </div>

        <ul className="w-full space-y-2" aria-label="Data confidence legend">
          {segments.map((segment) => {
            const isActive = hoveredId === segment.id;

            return (
              <li key={segment.id}>
                <button
                  type="button"
                  onMouseEnter={() => setHoveredId(segment.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onFocus={() => setHoveredId(segment.id)}
                  onBlur={() => setHoveredId(null)}
                  onClick={() =>
                    setHoveredId((prev) =>
                      prev === segment.id ? null : segment.id,
                    )
                  }
                  className={[
                    "w-full flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]",
                    isActive
                      ? "bg-[#154CB3]/[0.05] border-[#154CB3] shadow-2xs"
                      : "bg-[#FFFFFF] border-[#E2E8F0] hover:bg-[#F8FAFC]",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: segment.color }}
                      aria-hidden="true"
                    />
                    <span className="text-xs sm:text-sm font-medium text-[#0F172A] tabular-nums truncate">
                      {segment.label} &mdash; {segment.percentage}%
                    </span>
                  </span>

                  {segment.elementCount !== undefined && (
                    <span className="text-xs font-medium text-[#64748B] tabular-nums shrink-0">
                      {segment.elementCount} elements
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Card>
  );
}

export default DataConfidenceMixCard;
