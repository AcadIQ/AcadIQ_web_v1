"use client";

import { memo, useMemo } from "react";
import { Activity, Building2, RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type {
  AcadIQControlState,
  ConnectorStatus,
} from "@/lib/admin/controlStore";

export interface SystemCycleTabProps {
  state: AcadIQControlState;
  onUpdateProfile: (patch: {
    institutionName?: string;
    briefLabel?: string;
    reportingCycle?: string;
    dataLayerStatus?: string;
  }) => void;
  onToggleAutoDerive: (enabled: boolean) => void;
  onSyncConnector: (connectorId: string) => void;
  onToggleConnectorAutoSync: (connectorId: string, autoSync: boolean) => void;
}

const DATA_LAYER_STATUS_OPTIONS = [
  "Live Data Layer",
  "Syncing Connectors",
  "Audit Freeze",
  "Maintenance Mode",
];

const CONNECTOR_BADGE: Record<
  ConnectorStatus,
  { tone: BadgeTone; label: string }
> = {
  connected: { tone: "on_track", label: "Connected" },
  syncing: { tone: "stable", label: "Syncing" },
  attention: { tone: "watch", label: "Attention" },
};

const SHORT_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return `${SHORT_TIME_FORMATTER.format(date)} UTC`;
}

/**
 * Institutional metadata, reporting cycle, data layer status,
 * 7-channel connectors, and recent audit activity controls.
 */
export const SystemCycleTab = memo(function SystemCycleTab({
  state,
  onUpdateProfile,
  onToggleAutoDerive,
  onSyncConnector,
  onToggleConnectorAutoSync,
}: SystemCycleTabProps) {
  const connectedCount = useMemo(
    () => state.connectors.filter((c) => c.status === "connected").length,
    [state.connectors],
  );
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5 flex flex-col gap-6">
        <Card accentColor="primary">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2.5">
            <span
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
              aria-hidden="true"
            >
              <Building2 className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Institution &amp; Reporting Cycle
              </h2>
              <p className="text-xs text-[#64748B]">
                Synced across top header, sidebar, and executive overview
              </p>
            </div>
          </div>

          <div className="p-5 space-y-4">
            <div>
              <label
                htmlFor="admin-institution-name"
                className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Institution Name
              </label>
              <input
                id="admin-institution-name"
                type="text"
                value={state.overview.institutionName}
                onChange={(e) =>
                  onUpdateProfile({ institutionName: e.target.value })
                }
                className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="admin-reporting-cycle"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Active Cycle
                </label>
                <input
                  id="admin-reporting-cycle"
                  type="text"
                  value={state.overview.reportingCycle}
                  onChange={(e) =>
                    onUpdateProfile({ reportingCycle: e.target.value })
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm font-medium text-[#0F172A] tabular-nums focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="admin-data-layer-status"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Data Layer Status
                </label>
                <select
                  id="admin-data-layer-status"
                  value={state.overview.dataLayerStatus}
                  onChange={(e) =>
                    onUpdateProfile({ dataLayerStatus: e.target.value })
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                >
                  {DATA_LAYER_STATUS_OPTIONS.map((statusOption) => (
                    <option key={statusOption} value={statusOption}>
                      {statusOption}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-brief-label"
                className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Brief Classification
              </label>
              <input
                id="admin-brief-label"
                type="text"
                value={state.overview.briefLabel}
                onChange={(e) => onUpdateProfile({ briefLabel: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <div className="border-t border-[#E2E8F0] pt-4 flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-[#0F172A]">
                  Auto-derive Executive KPIs
                </div>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Recompute Overall Readiness, Open Gaps, and Data Confidence
                  automatically when framework scores or confidence counts
                  change.
                </p>
              </div>
              <input
                type="checkbox"
                aria-label="Auto-derive Executive KPIs"
                checked={state.autoDeriveKpis}
                onChange={(e) => onToggleAutoDerive(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#E2E8F0] accent-[#011F7B] cursor-pointer"
              />
            </div>
          </div>
        </Card>

        <Card accentColor="none">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-[#154CB3]" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Recent Admin Audit Log
              </h2>
            </div>
            <span className="text-xs font-medium text-[#64748B] tabular-nums">
              {state.auditLog.length} events
            </span>
          </div>

          <ul className="divide-y divide-[#E2E8F0] max-h-72 overflow-y-auto">
            {state.auditLog.slice(0, 8).map((entry) => (
              <li key={entry.id} className="px-5 py-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#0F172A]">
                    {entry.action}
                  </span>
                  <span className="text-[#64748B] tabular-nums shrink-0">
                    {formatShortTime(entry.timestamp)}
                  </span>
                </div>
                <div className="mt-0.5 text-[#64748B]">
                  Target: <span className="text-[#154CB3]">{entry.target}</span>{" "}
                  &bull; {entry.actor}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <div className="lg:col-span-7">
        <Card accentColor="blue" className="h-full">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                7-Channel Institutional Data Connectors
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Monitor source pipelines feeding atomic institutional data
                elements
              </p>
            </div>
            <span className="inline-flex items-center rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/18 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] tabular-nums">
              {connectedCount} / {state.connectors.length} connected
            </span>
          </div>

          <div className="divide-y divide-[#E2E8F0]">
            {state.connectors.map((connector) => {
              const badge = CONNECTOR_BADGE[connector.status];
              return (
                <div
                  key={connector.id}
                  className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#F8FAFC] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#0F172A]">
                        {connector.name}
                      </span>
                      <StatusBadge status={badge.tone} label={badge.label} />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B]">
                      <span>{connector.channel}</span>
                      <span aria-hidden="true">&bull;</span>
                      <span className="tabular-nums">
                        {connector.recordsSynced.toLocaleString()} records
                      </span>
                      <span aria-hidden="true">&bull;</span>
                      <span className="tabular-nums">
                        Synced {formatShortTime(connector.lastSyncedAt)}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <label className="inline-flex items-center gap-1.5 text-xs text-[#64748B] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={connector.autoSync}
                        onChange={(e) =>
                          onToggleConnectorAutoSync(
                            connector.id,
                            e.target.checked,
                          )
                        }
                        className="h-3.5 w-3.5 rounded border-[#E2E8F0] accent-[#154CB3]"
                      />
                      Auto-sync
                    </label>
                    <button
                      type="button"
                      onClick={() => onSyncConnector(connector.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-3 py-1.5 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      Sync Now
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>
    </div>
  );
});
