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
import { Card } from "@/components/ui/Card";
import {
  FACULTY_PRODUCTIVITY_MIX,
  type FacultyProductivitySegment,
} from "@/data/facultyMock";

export interface FacultyProductivityCardProps {
  segments?: FacultyProductivitySegment[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const RADIUS = 66;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/**
 * Interactive SVG donut chart displaying faculty research productivity mix
 * across Actively publishing, Occasional, and None logged, defaulting to 68%
 * ACTIVE in the center and updating on segment hover or focus.
 */
export function FacultyProductivityCard({
  segments = FACULTY_PRODUCTIVITY_MIX,
  className,
}: FacultyProductivityCardProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const activeSegment = useMemo(
    () => segments.find((segment) => segment.id === hoveredId) ?? null,
    [segments, hoveredId],
  );

  const slices = useMemo(
    () =>
      segments.reduce<
        Array<{
          segment: FacultyProductivitySegment;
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
      }, []),
    [segments],
  );

  const handleSegmentActivate = useCallback(
    (
      event:
        | MouseEvent<SVGElement | HTMLButtonElement>
        | FocusEvent<SVGElement | HTMLButtonElement>,
    ) => {
      const id = event.currentTarget.dataset.segmentId;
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
      const id = event.currentTarget.dataset.segmentId;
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
        const id = event.currentTarget.dataset.segmentId;
        if (id) {
          setHoveredId((prev) => (prev === id ? null : id));
        }
      }
    },
    [],
  );

  const defaultActivePct =
    segments.find((segment) => segment.id === "active")?.percentage ?? 68;
  const centerValue = activeSegment
    ? `${activeSegment.percentage}%`
    : `${defaultActivePct}%`;
  const centerLabel = activeSegment ? activeSegment.label : "ACTIVE";

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="Faculty productivity mix">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <PieChart className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Faculty Productivity Mix
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Scholarly publishing cadence across active faculty
            </p>
          </div>
        </div>

        <div className="p-5 flex flex-col items-center gap-5 my-auto">
          <div className="relative h-44 w-44 flex items-center justify-center">
            <svg
              viewBox="0 0 180 180"
              className="h-full w-full overflow-visible"
              role="group"
              aria-label="Faculty productivity mix donut chart"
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
                      data-segment-id={segment.id}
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
                      aria-label={`${segment.label}: ${segment.percentage}%`}
                      onMouseEnter={handleSegmentActivate}
                      onMouseLeave={handleSegmentDeactivate}
                      onFocus={handleSegmentActivate}
                      onBlur={handleSegmentDeactivate}
                      onKeyDown={handleCircleKeyDown}
                      className={[
                        "cursor-pointer transition-all duration-200 focus-visible:outline-2 focus-visible:outline-[#154CB3] focus-visible:outline-offset-2",
                        isDimmed ? "opacity-45" : "opacity-100",
                      ].join(" ")}
                    />
                  );
                })}
              </g>
            </svg>

            <div
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6"
              aria-live="polite"
            >
              <span className="font-mono text-3xl font-bold tracking-tight text-[#011F7B] tabular-nums leading-none">
                {centerValue}
              </span>
              <span className="mt-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B] leading-tight">
                {centerLabel}
              </span>
            </div>
          </div>

          <ul
            className="w-full space-y-2"
            aria-label="Faculty productivity mix legend"
          >
            {slices.map(({ segment }) => {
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
                        style={{ backgroundColor: segment.color }}
                        aria-hidden="true"
                      />
                      <span className="text-xs sm:text-sm font-medium text-[#0F172A] truncate">
                        {segment.label}
                      </span>
                    </span>

                    <span className="font-mono text-xs font-semibold text-[#011F7B] tabular-nums shrink-0">
                      {segment.percentage}%
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </Card>
  );
}

export default FacultyProductivityCard;
