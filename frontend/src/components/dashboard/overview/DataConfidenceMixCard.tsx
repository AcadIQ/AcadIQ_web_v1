"use client";

import {
  useCallback,
  useMemo,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { PieChart } from "lucide-react";
import type {
  DataConfidenceSegment,
  DataConfidenceSegmentId,
} from "@/types/institutional";

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

export interface DataConfidenceMixCardProps {
  segments: DataConfidenceSegment[];
  className?: string;
}

const RADIUS = 66;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const CONFIDENCE_SEGMENT_COLORS: Record<DataConfidenceSegmentId, string> = {
  verified: "#011F7B",
  needs_review: "#FFBA09",
  unverified: "#64748B",
};

const ALLOWED_CONFIDENCE_COLORS = new Set<string>(
  Object.values(CONFIDENCE_SEGMENT_COLORS),
);

function resolveSegmentColor(segment: DataConfidenceSegment): string {
  const normalized = segment.color.trim().toUpperCase();
  if (ALLOWED_CONFIDENCE_COLORS.has(normalized)) {
    return normalized;
  }
  return CONFIDENCE_SEGMENT_COLORS[segment.id] ?? "#64748B";
}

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

  const defaultSegment = useMemo(
    () => segments.find((segment) => segment.id === "verified") ?? segments[0],
    [segments],
  );

  const activeSegment = useMemo(
    () =>
      segments.find((segment) => segment.id === hoveredId) ?? defaultSegment,
    [segments, hoveredId, defaultSegment],
  );

  const slices = useMemo(
    () =>
      segments.reduce<
        Array<{
          segment: DataConfidenceSegment;
          resolvedColor: string;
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
          resolvedColor: resolveSegmentColor(segment),
          dashLength,
          offset: previousTotal,
        });
        return acc;
      }, []),
    [segments],
  );

  const handleSegmentActivate = useCallback(
    (
      event:
        | MouseEvent<SVGElement | HTMLButtonElement>
        | FocusEvent<SVGElement | HTMLButtonElement>,
    ) => {
      const id = event.currentTarget.dataset.segmentId as
        | DataConfidenceSegmentId
        | undefined;
      if (id) {
        setHoveredId(id);
      }
    },
    [],
  );

  const handleSegmentDeactivate = useCallback(() => {
    setHoveredId(null);
  }, []);

  const handleSegmentToggle = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      const id = event.currentTarget.dataset.segmentId as
        | DataConfidenceSegmentId
        | undefined;
      if (id) {
        setHoveredId((prev) => (prev === id ? null : id));
      }
    },
    [],
  );

  const handleCircleKeyDown = useCallback(
    (event: KeyboardEvent<SVGCircleElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        const id = event.currentTarget.dataset.segmentId as
          | DataConfidenceSegmentId
          | undefined;
        if (id) {
          setHoveredId((prev) => (prev === id ? null : id));
        }
      }
    },
    [],
  );

  return (
    <section
      aria-label="Data confidence mix"
      className={[
        "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="h-[3px] w-full bg-[#011F7B]" aria-hidden="true" />

      <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start gap-3">
        <span
          className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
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
              {slices.map(({ segment, resolvedColor, dashLength, offset }) => {
                const isActive = hoveredId === segment.id;
                const isDimmed = hoveredId !== null && !isActive;

                return (
                  <circle
                    key={segment.id}
                    data-segment-id={segment.id}
                    cx={90}
                    cy={90}
                    r={RADIUS}
                    fill="none"
                    stroke={resolvedColor}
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
                    onMouseEnter={handleSegmentActivate}
                    onMouseLeave={handleSegmentDeactivate}
                    onFocus={handleSegmentActivate}
                    onBlur={handleSegmentDeactivate}
                    onKeyDown={handleCircleKeyDown}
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
              <span className="font-mono text-3xl font-bold tracking-tight text-[#011F7B] tabular-nums leading-none">
                {activeSegment.percentage}%
              </span>
              <span className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                {activeSegment.label}
              </span>
            </div>
          )}
        </div>

        <ul className="w-full space-y-2" aria-label="Data confidence legend">
          {slices.map(({ segment, resolvedColor }) => {
            const isActive = hoveredId === segment.id;

            return (
              <li key={segment.id}>
                <button
                  type="button"
                  data-segment-id={segment.id}
                  onMouseEnter={handleSegmentActivate}
                  onMouseLeave={handleSegmentDeactivate}
                  onFocus={handleSegmentActivate}
                  onBlur={handleSegmentDeactivate}
                  onClick={handleSegmentToggle}
                  className={[
                    "w-full flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]",
                    isActive
                      ? `bg-[#154CB3]/[0.06] border-[#154CB3] ${CLAY_SHADOW}`
                      : "bg-[#FFFFFF]/80 border-[#E2E8F0] hover:bg-[#F8FAFC]",
                  ].join(" ")}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: resolvedColor }}
                      aria-hidden="true"
                    />
                    <span className="text-xs sm:text-sm font-medium text-[#0F172A] tabular-nums truncate">
                      {segment.label} &mdash; {segment.percentage}%
                    </span>
                  </span>

                  {segment.elementCount !== undefined && (
                    <span className="font-mono text-xs font-medium text-[#64748B] tabular-nums shrink-0">
                      {segment.elementCount} elements
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

export default DataConfidenceMixCard;
