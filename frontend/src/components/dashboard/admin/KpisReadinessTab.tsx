"use client";

import { memo } from "react";
import { BarChart3, Gauge, PieChart } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { AcadIQControlState } from "@/lib/admin/controlStore";
import type {
  DataConfidenceSegmentId,
  KpiAccent,
} from "@/types/institutional";

export interface KpisReadinessTabProps {
  state: AcadIQControlState;
  onUpdateKpi: (
    kpiId: string,
    patch: {
      value?: string | number;
      unit?: string;
      subtext?: string;
      trend?: string;
      accent?: KpiAccent;
    },
  ) => void;
  onUpdateFramework: (
    frameworkId: string,
    patch: {
      scorePct?: number;
      openGapsCount?: number;
      sharedElementsCount?: number;
      owningUnit?: string;
    },
  ) => void;
  onUpdateConfidenceCount: (
    segmentId: DataConfidenceSegmentId,
    elementCount: number,
  ) => void;
}

const DERIVED_KPI_IDS = new Set([
  "overall-readiness",
  "frameworks-tracked",
  "open-gaps",
  "data-confidence",
]);

const CONFIDENCE_SEGMENT_COLORS: Record<DataConfidenceSegmentId, string> = {
  verified: "#011F7B",
  needs_review: "#FFBA09",
  unverified: "#64748B",
};

const ALLOWED_CONFIDENCE_COLORS = new Set<string>(
  Object.values(CONFIDENCE_SEGMENT_COLORS),
);

function resolveConfidenceColor(
  id: DataConfidenceSegmentId,
  color: string,
): string {
  const normalized = color.trim().toUpperCase();
  if (ALLOWED_CONFIDENCE_COLORS.has(normalized)) {
    return normalized;
  }
  return CONFIDENCE_SEGMENT_COLORS[id] ?? "#64748B";
}

/**
 * Live editor for Overview KPI metrics, Framework Readiness scores & gaps,
 * and Data Confidence element distribution.
 */
export const KpisReadinessTab = memo(function KpisReadinessTab({
  state,
  onUpdateKpi,
  onUpdateFramework,
  onUpdateConfidenceCount,
}: KpisReadinessTabProps) {
  return (
    <div className="space-y-6">
      <Card accentColor="primary">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
              aria-hidden="true"
            >
              <Gauge className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Executive KPI Summary Strip
              </h2>
              <p className="text-xs text-[#64748B]">
                {state.autoDeriveKpis
                  ? "Auto-derivation active: Overall Readiness, Frameworks, Open Gaps & Confidence sync from framework and confidence inputs below."
                  : "Manual override mode: edit every KPI figure directly."}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B]">
            5 KPI cards
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 p-5">
          {state.overview.kpis.map((kpi) => {
            const isLockedByAuto =
              state.autoDeriveKpis && DERIVED_KPI_IDS.has(kpi.id);

            return (
              <div
                key={kpi.id}
                className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.05em] text-[#011F7B]">
                    {kpi.label}
                  </span>
                  {isLockedByAuto && (
                    <span className="rounded bg-[#154CB3]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#154CB3]">
                      Auto
                    </span>
                  )}
                </div>

                <div>
                  <label
                    htmlFor={`kpi-val-${kpi.id}`}
                    className="block text-[11px] font-medium text-[#64748B]"
                  >
                    Value
                  </label>
                  <input
                    id={`kpi-val-${kpi.id}`}
                    type="text"
                    disabled={isLockedByAuto}
                    value={String(kpi.value)}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const num = Number(raw);
                      onUpdateKpi(kpi.id, {
                        value:
                          raw.trim() !== "" && !Number.isNaN(num) ? num : raw,
                      });
                    }}
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-sm font-semibold text-[#0F172A] tabular-nums disabled:bg-[#F8FAFC] disabled:text-[#64748B] focus:border-[#154CB3] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`kpi-sub-${kpi.id}`}
                    className="block text-[11px] font-medium text-[#64748B]"
                  >
                    Trend / Subtext
                  </label>
                  <input
                    id={`kpi-sub-${kpi.id}`}
                    type="text"
                    value={kpi.trend ?? kpi.subtext ?? ""}
                    onChange={(e) =>
                      onUpdateKpi(kpi.id, {
                        subtext: e.target.value,
                        trend: kpi.trend ? e.target.value : undefined,
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor={`kpi-accent-${kpi.id}`}
                    className="block text-[11px] font-medium text-[#64748B]"
                  >
                    Card Accent
                  </label>
                  <select
                    id={`kpi-accent-${kpi.id}`}
                    value={kpi.accent}
                    onChange={(e) =>
                      onUpdateKpi(kpi.id, {
                        accent: e.target.value as KpiAccent,
                      })
                    }
                    className="mt-1 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  >
                    <option value="primary">Primary Blue (#011F7B)</option>
                    <option value="blue">Brand Blue (#154CB3)</option>
                    <option value="gold">Accent Gold (#FFBA09)</option>
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7">
          <Card accentColor="blue" className="h-full">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2.5">
              <span
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
                aria-hidden="true"
              >
                <BarChart3 className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Framework Readiness &amp; Open Gaps
                </h2>
                <p className="text-xs text-[#64748B]">
                  Adjust readiness percentages (&ge;80% On Track, 60&ndash;79%
                  Watch, &lt;60% At Risk)
                </p>
              </div>
            </div>

            <div className="divide-y divide-[#E2E8F0]">
              {state.overview.frameworkReadiness.map((fw) => (
                <div key={fw.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-semibold text-[#0F172A]">
                        {fw.shortCode}
                      </span>
                      <span className="ml-2 text-xs text-[#64748B]">
                        {fw.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-sm font-bold text-[#011F7B] tabular-nums">
                        {fw.scorePct}%
                      </span>
                      <StatusBadge status={fw.status} />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                    <div className="sm:col-span-6">
                      <label
                        htmlFor={`fw-slider-${fw.id}`}
                        className="sr-only"
                      >
                        {fw.shortCode} readiness percentage
                      </label>
                      <input
                        id={`fw-slider-${fw.id}`}
                        type="range"
                        min={0}
                        max={100}
                        value={fw.scorePct}
                        onChange={(e) =>
                          onUpdateFramework(fw.id, {
                            scorePct: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[#011F7B] cursor-pointer"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label
                        htmlFor={`fw-gaps-${fw.id}`}
                        className="block text-[11px] font-medium text-[#64748B]"
                      >
                        Open Gaps
                      </label>
                      <input
                        id={`fw-gaps-${fw.id}`}
                        type="number"
                        min={0}
                        max={999}
                        value={fw.openGapsCount}
                        onChange={(e) =>
                          onUpdateFramework(fw.id, {
                            openGapsCount: Math.max(0, Number(e.target.value)),
                          })
                        }
                        className="mt-0.5 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                      />
                    </div>

                    <div className="sm:col-span-3">
                      <label
                        htmlFor={`fw-shared-${fw.id}`}
                        className="block text-[11px] font-medium text-[#64748B]"
                      >
                        Shared Items
                      </label>
                      <input
                        id={`fw-shared-${fw.id}`}
                        type="number"
                        min={0}
                        max={999}
                        value={fw.sharedElementsCount}
                        onChange={(e) =>
                          onUpdateFramework(fw.id, {
                            sharedElementsCount: Math.max(
                              0,
                              Number(e.target.value),
                            ),
                          })
                        }
                        className="mt-0.5 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-xs font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="lg:col-span-5">
          <Card accentColor="gold" className="h-full">
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2.5">
              <span
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#FFBA09]/55 bg-[#FFBA09]/20 text-[#011F7B]"
                aria-hidden="true"
              >
                <PieChart className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Data Confidence Distribution
                </h2>
                <p className="text-xs text-[#64748B]">
                  Element counts normalize automatically to 100%
                </p>
              </div>
            </div>

            <div className="p-5 space-y-5">
              <div
                className="h-3.5 w-full rounded-full overflow-hidden flex bg-[#E2E8F0]"
                aria-label="Normalized confidence distribution bar"
              >
                {state.overview.dataConfidenceMix.map((seg) => (
                  <div
                    key={seg.id}
                    style={{
                      width: `${seg.percentage}%`,
                      backgroundColor: resolveConfidenceColor(seg.id, seg.color),
                    }}
                    title={`${seg.label}: ${seg.percentage}%`}
                    className="h-full transition-all duration-300"
                  />
                ))}
              </div>

              <div className="space-y-4">
                {state.overview.dataConfidenceMix.map((seg) => (
                  <div
                    key={seg.id}
                    className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-3 w-3 rounded-full shrink-0"
                        style={{
                          backgroundColor: resolveConfidenceColor(
                            seg.id,
                            seg.color,
                          ),
                        }}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="text-sm font-semibold text-[#0F172A]">
                          {seg.label}
                        </div>
                        <div className="text-xs text-[#64748B] tabular-nums">
                          {seg.percentage}% of shared elements
                        </div>
                      </div>
                    </div>

                    <div className="w-28 shrink-0">
                      <label
                        htmlFor={`conf-count-${seg.id}`}
                        className="block text-[11px] font-medium text-[#64748B]"
                      >
                        Elements
                      </label>
                      <input
                        id={`conf-count-${seg.id}`}
                        type="number"
                        min={0}
                        max={9999}
                        value={seg.elementCount ?? 0}
                        onChange={(e) =>
                          onUpdateConfidenceCount(
                            seg.id,
                            Math.max(0, Number(e.target.value)),
                          )
                        }
                        className="mt-0.5 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-sm font-semibold text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
});
