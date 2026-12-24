"use client";

import { useMemo, useState } from "react";
import { PieChart as PieChartIcon } from "lucide-react";
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from "recharts";
import { Card } from "@/components/ui/Card";
import {
  ChartTableToggle,
  type ChartTableMode,
} from "@/components/ui/ChartTableToggle";
import { EmptyState } from "@/components/ui/EmptyState";
import type {
  DataConfidenceSegment,
  OverviewConfidenceSegmentId,
} from "@/types/institutional";

export interface DataConfidenceMixCardProps {
  segments: DataConfidenceSegment[];
  className?: string;
}

const FALLBACK_SEGMENT_COLORS: Record<OverviewConfidenceSegmentId, string> = {
  verified: "#10B981",
  submitted: "#154CB3",
  needs_review: "#F59E0B",
  draft: "#64748B",
  unverified: "#94A3B8",
};

const HEX_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

function resolveSegmentColor(
  effectiveId: OverviewConfidenceSegmentId,
  rawColor: string | undefined,
): string {
  const trimmed = rawColor?.trim() ?? "";
  if (HEX_COLOR_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return FALLBACK_SEGMENT_COLORS[effectiveId] ?? "#64748B";
}

/**
 * Recharts donut visualization and accessible Data Table view for
 * institutional data confidence distribution across verification buckets.
 */
export function DataConfidenceMixCard({
  segments,
  className,
}: DataConfidenceMixCardProps) {
  const [viewMode, setViewMode] = useState<ChartTableMode>("chart");
  const [selectedId, setSelectedId] =
    useState<OverviewConfidenceSegmentId | null>(null);

  const enrichedSegments = useMemo(
    () =>
      segments.map((segment) => {
        const effectiveId: OverviewConfidenceSegmentId =
          segment.rawId ?? segment.id;
        return {
          ...segment,
          effectiveId,
          resolvedColor: resolveSegmentColor(effectiveId, segment.color),
        };
      }),
    [segments],
  );

  const totalElements = useMemo(
    () =>
      enrichedSegments.reduce(
        (sum, seg) => sum + (seg.elementCount ?? 0),
        0,
      ),
    [enrichedSegments],
  );

  const hasData = useMemo(
    () =>
      enrichedSegments.length > 0 &&
      (totalElements > 0 ||
        enrichedSegments.some((seg) => seg.percentage > 0)),
    [enrichedSegments, totalElements],
  );

  const activeSegment = useMemo(() => {
    if (!hasData) {
      return null;
    }
    return (
      enrichedSegments.find((seg) => seg.effectiveId === selectedId) ??
      enrichedSegments.find((seg) => seg.effectiveId === "verified") ??
      enrichedSegments[0] ??
      null
    );
  }, [enrichedSegments, hasData, selectedId]);

  return (
    <Card
      className={["flex flex-col", className].filter(Boolean).join(" ")}
      aria-label="Data confidence mix"
    >
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
            aria-hidden="true"
          >
            <PieChartIcon className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Data Confidence Mix
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Verification distribution across institutional submissions
            </p>
          </div>
        </div>

        <ChartTableToggle
          mode={viewMode}
          onChange={setViewMode}
          ariaLabel="Data confidence mix view mode"
        />
      </div>

      {!hasData ? (
        <div className="p-5 my-auto">
          <EmptyState
            title="No confidence metrics yet"
            description="Submit and review institutional records to view verified, pending review, needs review, and draft shares."
            icon={PieChartIcon}
            className="border-dashed shadow-none"
          />
        </div>
      ) : viewMode === "chart" ? (
        <div className="p-5 flex flex-col gap-5 my-auto">
          <div
            className="relative h-56 w-full min-w-0 flex items-center justify-center"
            role="img"
            aria-label="Data confidence distribution donut chart"
          >
            <ResponsiveContainer
              width="100%"
              height={220}
              minWidth={0}
              minHeight={200}
              initialDimension={{ width: 320, height: 220 }}
            >
              <PieChart>
                <Pie
                  data={enrichedSegments}
                  dataKey="percentage"
                  nameKey="label"
                  cx="50%"
                  cy="50%"
                  innerRadius={56}
                  outerRadius={84}
                  paddingAngle={2}
                  stroke="#FFFFFF"
                  strokeWidth={2}
                  onClick={(_sectorData, index) => {
                    const targetSegment = enrichedSegments[index];
                    if (targetSegment) {
                      const nextId = targetSegment.effectiveId;
                      setSelectedId((prev) => (prev === nextId ? null : nextId));
                    }
                  }}
                >
                  {enrichedSegments.map((seg) => {
                    const isDimmed =
                      selectedId !== null && selectedId !== seg.effectiveId;
                    return (
                      <Cell
                        key={seg.effectiveId}
                        fill={seg.resolvedColor}
                        fillOpacity={isDimmed ? 0.35 : 1}
                        className="cursor-pointer outline-none"
                      />
                    );
                  })}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#FFFFFF",
                    borderColor: "#E2E8F0",
                    borderRadius: "10px",
                    fontSize: "12px",
                    color: "#0F172A",
                  }}
                  formatter={(value, name) => [
                    `${String(value ?? 0)}%`,
                    String(name ?? ""),
                  ]}
                />
              </PieChart>
            </ResponsiveContainer>

            {activeSegment && (
              <div
                className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-10"
                aria-live="polite"
              >
                <span className="font-mono text-2xl font-bold tracking-tight text-[#011F7B] tabular-nums leading-none">
                  {activeSegment.percentage}%
                </span>
                <span className="mt-1 max-w-[120px] text-[11px] font-semibold text-[#475569] leading-tight">
                  {activeSegment.label}
                </span>
              </div>
            )}
          </div>

          <ul className="w-full space-y-2" aria-label="Data confidence legend">
            {enrichedSegments.map((segment) => {
              const isActive = selectedId === segment.effectiveId;
              return (
                <li key={segment.effectiveId}>
                  <button
                    type="button"
                    aria-pressed={isActive}
                    onClick={() =>
                      setSelectedId((prev) =>
                        prev === segment.effectiveId ? null : segment.effectiveId,
                      )
                    }
                    className={[
                      "w-full cursor-pointer flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]",
                      isActive
                        ? "border-[#154CB3] bg-[#154CB3]/[0.06]"
                        : "border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]",
                    ].join(" ")}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: segment.resolvedColor }}
                        aria-hidden="true"
                      />
                      <span className="text-xs sm:text-sm font-medium text-[#0F172A] tabular-nums truncate">
                        {segment.label} &mdash; {segment.percentage}%
                      </span>
                    </span>

                    {segment.elementCount !== undefined && (
                      <span className="font-mono text-xs font-medium text-[#475569] tabular-nums shrink-0">
                        {segment.elementCount} records
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <div className="p-5 my-auto overflow-x-auto">
          <table
            className="w-full border-collapse text-left text-xs"
            aria-label="Data confidence mix data table"
          >
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569]">
                <th scope="col" className="px-3.5 py-2.5">
                  Verification Status
                </th>
                <th scope="col" className="px-3.5 py-2.5 text-right">
                  Records
                </th>
                <th scope="col" className="px-3.5 py-2.5 text-right">
                  Share
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {enrichedSegments.map((segment) => (
                <tr key={segment.effectiveId} className="hover:bg-[#F8FAFC]/80">
                  <td className="px-3.5 py-3">
                    <span className="inline-flex items-center gap-2 font-medium text-[#0F172A]">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: segment.resolvedColor }}
                        aria-hidden="true"
                      />
                      {segment.label}
                    </span>
                  </td>
                  <td className="px-3.5 py-3 text-right font-mono font-medium text-[#0F172A] tabular-nums">
                    {segment.elementCount ?? 0}
                  </td>
                  <td className="px-3.5 py-3 text-right font-mono font-semibold text-[#011F7B] tabular-nums">
                    {segment.percentage}%
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#CBD5E1] bg-[#F8FAFC] font-semibold text-[#0F172A]">
                <td className="px-3.5 py-2.5">Total</td>
                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                  {totalElements}
                </td>
                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                  {Math.round(
                    enrichedSegments.reduce(
                      (sum, seg) => sum + seg.percentage,
                      0,
                    ) * 10,
                  ) / 10}
                  %
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Card>
  );
}

export default DataConfidenceMixCard;
