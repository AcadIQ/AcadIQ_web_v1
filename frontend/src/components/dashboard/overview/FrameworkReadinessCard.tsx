"use client";

import { useMemo, useState } from "react";
import { BarChart3, ChevronDown, Filter, Layers } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card } from "@/components/ui/Card";
import {
  ChartTableToggle,
  type ChartTableMode,
} from "@/components/ui/ChartTableToggle";
import { EmptyState } from "@/components/ui/EmptyState";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type {
  FrameworkReadinessItem,
  ReadinessStatus,
  SubmissionRecord,
} from "@/types/institutional";

const BAR_FILL_COLORS: Record<ReadinessStatus, string> = {
  on_track: "#011F7B",
  watch: "#FFBA09",
  at_risk: "#DC2626",
};

const SYNC_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

export interface FrameworkReadinessCardProps {
  items: FrameworkReadinessItem[];
  submissions?: SubmissionRecord[];
  selectedFramework?: string | null;
  onSelectFramework?: (frameworkCode: string | null) => void;
  onFilterSubmissions?: (frameworkCode: string) => void;
  className?: string;
}

function formatSyncedTimestamp(isoString: string): string {
  if (!isoString) {
    return "Not synced";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return `${SYNC_TIMESTAMP_FORMATTER.format(date)} UTC`;
}

function matchesFramework(
  submission: SubmissionRecord,
  framework: FrameworkReadinessItem,
): boolean {
  const subCode = submission.framework_code.trim().toUpperCase();
  return (
    subCode === framework.shortCode.trim().toUpperCase() ||
    subCode === framework.id.trim().toUpperCase()
  );
}

/**
 * Empirical framework readiness card featuring a Recharts bar chart,
 * accessible Chart/Table toggle, and interactive drill-down inspection
 * wired to live submissions.
 */
export function FrameworkReadinessCard({
  items,
  submissions = [],
  selectedFramework,
  onSelectFramework,
  onFilterSubmissions,
  className,
}: FrameworkReadinessCardProps) {
  const [viewMode, setViewMode] = useState<ChartTableMode>("chart");
  const [internalSelected, setInternalSelected] = useState<string | null>(null);

  const activeFrameworkCode =
    selectedFramework !== undefined ? selectedFramework : internalSelected;

  const handleToggleFramework = (shortCode: string) => {
    const next = activeFrameworkCode === shortCode ? null : shortCode;
    if (onSelectFramework) {
      onSelectFramework(next);
    } else {
      setInternalSelected(next);
    }
  };

  const selectedItem = useMemo(
    () =>
      items.find(
        (item) =>
          item.shortCode === activeFrameworkCode ||
          item.id === activeFrameworkCode,
      ) ?? null,
    [items, activeFrameworkCode],
  );

  const drilldownSubmissions = useMemo(() => {
    if (!selectedItem) {
      return [];
    }
    return submissions.filter((sub) => matchesFramework(sub, selectedItem));
  }, [selectedItem, submissions]);

  return (
    <Card
      className={["flex flex-col", className].filter(Boolean).join(" ")}
      aria-label="Framework readiness posture"
    >
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
            aria-hidden="true"
          >
            <BarChart3 className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Framework Readiness
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Cross-framework compliance posture derived from verified elements
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums">
            {items.length} frameworks
          </span>
          <ChartTableToggle
            mode={viewMode}
            onChange={setViewMode}
            ariaLabel="Framework readiness view mode"
          />
        </div>
      </div>

      {items.length === 0 ? (
        <div className="p-5">
          <EmptyState
            title="No active frameworks configured"
            description="Configured accreditation and statutory frameworks will appear here once active in your institutional workspace."
            icon={Layers}
            className="border-dashed shadow-none"
          />
        </div>
      ) : (
        <div className="flex-1 flex flex-col">
          {viewMode === "chart" ? (
            <div className="p-5 space-y-4">
              <div
                className="h-60 w-full min-w-0"
                role="img"
                aria-label="Framework readiness score bar chart"
              >
                <ResponsiveContainer
                  width="100%"
                  height={230}
                  minWidth={0}
                  minHeight={220}
                  initialDimension={{ width: 520, height: 230 }}
                >
                  <BarChart
                    data={items}
                    margin={{ top: 8, right: 12, left: -12, bottom: 4 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke="#E2E8F0"
                    />
                    <XAxis
                      dataKey="shortCode"
                      tick={{ fill: "#0F172A", fontSize: 12, fontWeight: 600 }}
                      axisLine={{ stroke: "#CBD5E1" }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tickFormatter={(val: number) => `${val}%`}
                      tick={{ fill: "#64748B", fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      cursor={{ fill: "rgba(21, 76, 179, 0.06)" }}
                      contentStyle={{
                        backgroundColor: "#FFFFFF",
                        borderColor: "#E2E8F0",
                        borderRadius: "10px",
                        fontSize: "12px",
                        color: "#0F172A",
                      }}
                      formatter={(value) => [`${String(value ?? 0)}%`, "Readiness"]}
                    />
                    <Bar
                      dataKey="scorePct"
                      radius={[6, 6, 0, 0]}
                      maxBarSize={44}
                      onClick={(_barData, index) => {
                        const targetItem = items[index];
                        if (targetItem) {
                          handleToggleFramework(targetItem.shortCode);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      {items.map((entry) => {
                        const isSelected =
                          selectedItem?.shortCode === entry.shortCode;
                        return (
                          <Cell
                            key={entry.id}
                            fill={
                              isSelected
                                ? "#154CB3"
                                : BAR_FILL_COLORS[entry.status]
                            }
                          />
                        );
                      })}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                role="list"
                aria-label="Inspect framework readiness details"
              >
                {items.map((item) => {
                  const isSelected = selectedItem?.shortCode === item.shortCode;
                  const panelId = `framework-detail-${item.id}`;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-expanded={isSelected}
                      aria-controls={panelId}
                      onClick={() => handleToggleFramework(item.shortCode)}
                      className={[
                        "flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]",
                        isSelected
                          ? "border-[#154CB3] bg-[#154CB3]/[0.06]"
                          : "border-[#E2E8F0] bg-[#F8FAFC]/70 hover:border-[#CBD5E1] hover:bg-[#F8FAFC]",
                      ].join(" ")}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#0F172A] truncate">
                          {item.shortCode} · {item.name}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                          {item.verifiedCount !== undefined &&
                          item.targetElements !== undefined
                            ? `${item.verifiedCount} / ${item.targetElements} verified`
                            : `${item.sharedElementsCount} shared elements`}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono text-xs font-bold text-[#011F7B] tabular-nums">
                          {item.scorePct}%
                        </span>
                        <StatusBadge status={item.status} />
                        <ChevronDown
                          aria-hidden="true"
                          className={`h-3.5 w-3.5 transition-transform duration-150 ${
                            isSelected
                              ? "rotate-180 text-[#154CB3]"
                              : "text-[#64748B]"
                          }`}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table
                className="w-full border-collapse text-left text-xs"
                aria-label="Framework readiness data table"
              >
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569]">
                    <th scope="col" className="px-4 py-3">
                      Framework
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Readiness
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Verified / Target
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Open Gaps
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Owning Unit
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Last Synced
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Inspect
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {items.map((item) => {
                    const isSelected = selectedItem?.shortCode === item.shortCode;
                    const panelId = `framework-detail-${item.id}`;
                    const verifiedLabel =
                      item.verifiedCount !== undefined &&
                      item.targetElements !== undefined
                        ? `${item.verifiedCount} / ${item.targetElements}`
                        : `${item.sharedElementsCount}`;

                    return (
                      <tr
                        key={item.id}
                        className={
                          isSelected
                            ? "bg-[#154CB3]/[0.04]"
                            : "hover:bg-[#F8FAFC]/80"
                        }
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[#0F172A]">
                            {item.shortCode}
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {item.name}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#011F7B] tabular-nums">
                              {item.scorePct}%
                            </span>
                            <StatusBadge status={item.status} />
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium text-[#0F172A] tabular-nums">
                          {verifiedLabel}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-[#0F172A] tabular-nums">
                          {item.openGapsCount}
                        </td>
                        <td className="px-4 py-3 text-[#475569]">
                          {item.owningUnit}
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-[#64748B] tabular-nums whitespace-nowrap">
                          {formatSyncedTimestamp(item.lastSyncedAt)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            aria-expanded={isSelected}
                            aria-controls={panelId}
                            onClick={() => handleToggleFramework(item.shortCode)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#011F7B] hover:border-[#154CB3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
                          >
                            <span>{isSelected ? "Hide" : "Inspect"}</span>
                            <ChevronDown
                              aria-hidden="true"
                              className={`h-3 w-3 transition-transform ${
                                isSelected ? "rotate-180" : ""
                              }`}
                            />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {selectedItem && (
            <div
              id={`framework-detail-${selectedItem.id}`}
              role="region"
              aria-label={`${selectedItem.shortCode} framework details`}
              className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#0F172A]">
                    {selectedItem.shortCode} · {selectedItem.name}
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    Live provenance &amp; filtered institutional submissions
                  </p>
                </div>

                {onFilterSubmissions && (
                  <button
                    type="button"
                    onClick={() => onFilterSubmissions(selectedItem.shortCode)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#154CB3]/25 bg-white px-3 py-1.5 text-xs font-semibold text-[#011F7B] hover:border-[#154CB3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
                  >
                    <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Filter in Submission Workspace</span>
                  </button>
                )}
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                    Verified / Target
                  </dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                    {selectedItem.verifiedCount !== undefined &&
                    selectedItem.targetElements !== undefined
                      ? `${selectedItem.verifiedCount} / ${selectedItem.targetElements}`
                      : `${selectedItem.sharedElementsCount} shared`}
                    {selectedItem.pendingCount !== undefined && (
                      <span className="ml-1.5 text-xs font-normal text-[#64748B]">
                        ({selectedItem.pendingCount} pending)
                      </span>
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                    Open Gaps
                  </dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                    {selectedItem.openGapsCount}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                    Owning Unit
                  </dt>
                  <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                    {selectedItem.owningUnit}
                  </dd>
                </div>

                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                    Last Synced
                  </dt>
                  <dd className="mt-1 font-mono text-xs font-medium text-[#0F172A] tabular-nums leading-snug">
                    {formatSyncedTimestamp(selectedItem.lastSyncedAt)}
                  </dd>
                </div>
              </dl>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-[#0F172A]">
                  Recent {selectedItem.shortCode} Submissions (
                  <span className="font-mono tabular-nums">
                    {drilldownSubmissions.length}
                  </span>
                  )
                </h4>

                {drilldownSubmissions.length === 0 ? (
                  <p className="text-xs text-[#64748B]">
                    No live submissions recorded for {selectedItem.shortCode}{" "}
                    yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white">
                    {drilldownSubmissions.slice(0, 5).map((sub) => (
                      <li
                        key={sub.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-[#154CB3] tabular-nums">
                            {sub.element_code}
                          </span>
                          <span className="mx-1.5 text-[#CBD5E1]">·</span>
                          <span className="font-medium text-[#0F172A]">
                            {sub.metric_label}
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums">
                          <span className="font-semibold text-[#011F7B]">
                            {sub.metric_value} {sub.unit}
                          </span>
                          <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#475569]">
                            {sub.status}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#64748B]">
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-[#011F7B] shrink-0"
            aria-hidden="true"
          />
          On track &ge; 80%
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-[#FFBA09] shrink-0"
            aria-hidden="true"
          />
          Watch 60&ndash;79%
        </span>
        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
          <span
            className="h-2 w-2 rounded-full bg-red-600 shrink-0"
            aria-hidden="true"
          />
          At risk &lt; 60%
        </span>
      </div>
    </Card>
  );
}

export default FrameworkReadinessCard;
