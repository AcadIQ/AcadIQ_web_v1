"use client";

import { memo, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Layers, Search, Users } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import type {
  DomainOwnerControl,
  ModuleControlRecord,
  ModuleRolloutStatus,
} from "@/lib/admin/controlStore";

export interface ModulesOwnersTabProps {
  modules: ModuleControlRecord[];
  domainOwners: DomainOwnerControl[];
  onUpdateModule: (
    moduleId: number,
    patch: Partial<Pick<ModuleControlRecord, "status" | "owner" | "notes">>,
  ) => void;
  onUpdateDomainOwner: (
    ownerId: string,
    patch: Partial<Pick<DomainOwnerControl, "owner" | "channel" | "verified">>,
  ) => void;
}

const MODULE_STATUS_CONFIG: Record<
  ModuleRolloutStatus,
  { tone: BadgeTone; label: string }
> = {
  live: { tone: "on_track", label: "Live" },
  queued: { tone: "watch", label: "Queued" },
  maintenance: { tone: "at_risk", label: "Maintenance" },
};

const ROLLOUT_STATUS_OPTIONS: { id: ModuleRolloutStatus; label: string }[] = [
  { id: "live", label: "Live" },
  { id: "queued", label: "Queued" },
  { id: "maintenance", label: "Maintenance" },
];

/**
 * Controls rollout status, accountable owners, and channel assignments across
 * all 15 platform modules and 8 institutional data domains.
 */
export const ModulesOwnersTab = memo(function ModulesOwnersTab({
  modules,
  domainOwners,
  onUpdateModule,
  onUpdateDomainOwner,
}: ModulesOwnersTabProps) {
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLowerCase();

  const filteredModules = useMemo(
    () =>
      normalizedQuery
        ? modules.filter(
            (mod) =>
              mod.title.toLowerCase().includes(normalizedQuery) ||
              mod.code.includes(normalizedQuery) ||
              mod.owner.toLowerCase().includes(normalizedQuery),
          )
        : modules,
    [modules, normalizedQuery],
  );

  const liveCount = useMemo(
    () => modules.filter((m) => m.status === "live").length,
    [modules],
  );

  return (
    <div className="space-y-6">
      <Card accentColor="primary">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
              aria-hidden="true"
            >
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Platform Modules Registry (01&ndash;15)
              </h2>
              <p className="text-xs text-[#64748B]">
                Toggle operational rollout status and accountable leads across
                all 15 workspaces
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/18 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A] tabular-nums">
              {liveCount} / {modules.length} live
            </span>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Filter modules"
                placeholder="Filter modules..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] pl-8 pr-3 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="divide-y divide-[#E2E8F0]">
          {filteredModules.map((mod) => {
            const badge = MODULE_STATUS_CONFIG[mod.status];
            return (
              <div
                key={mod.id}
                className="px-5 py-3.5 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center hover:bg-[#F8FAFC] transition-colors"
              >
                <div className="lg:col-span-5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded bg-[#011F7B] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white tabular-nums">
                      {mod.code}
                    </span>
                    <span className="text-sm font-semibold text-[#0F172A]">
                      {mod.title}
                    </span>
                    <StatusBadge status={badge.tone} label={badge.label} />
                  </div>
                  <p className="mt-1 text-xs text-[#64748B] truncate">
                    {mod.notes}
                  </p>
                </div>

                <div className="lg:col-span-3">
                  <label htmlFor={`mod-owner-${mod.id}`} className="sr-only">
                    Owner for {mod.title}
                  </label>
                  <input
                    id={`mod-owner-${mod.id}`}
                    type="text"
                    value={mod.owner}
                    onChange={(e) =>
                      onUpdateModule(mod.id, { owner: e.target.value })
                    }
                    className="w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />
                </div>

                <div className="lg:col-span-4 flex flex-wrap items-center justify-between lg:justify-end gap-2">
                  <div
                    className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5"
                    role="group"
                    aria-label={`Status for ${mod.title}`}
                  >
                    {ROLLOUT_STATUS_OPTIONS.map((opt) => {
                      const active = mod.status === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            onUpdateModule(mod.id, { status: opt.id })
                          }
                          className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                            active
                              ? "bg-[#011F7B] text-white shadow-2xs"
                              : "text-[#64748B] hover:text-[#0F172A]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <Link
                    href={mod.href}
                    aria-label={`Open ${mod.title}`}
                    className="inline-flex items-center gap-1 rounded-md border border-[#154CB3]/25 bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-semibold text-[#154CB3] hover:border-[#154CB3] hover:bg-[#154CB3]/6"
                  >
                    Open
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card accentColor="blue">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2.5">
          <span
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
            aria-hidden="true"
          >
            <Users className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Domain Owners &amp; Approval Routing
            </h2>
            <p className="text-xs text-[#64748B]">
              Accountable institutional offices responsible for source sign-off
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-5">
          {domainOwners.map((entry) => (
            <div
              key={entry.id}
              className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#0F172A]">
                  {entry.domain}
                </span>
                <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#011F7B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={entry.verified}
                    onChange={(e) =>
                      onUpdateDomainOwner(entry.id, {
                        verified: e.target.checked,
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-[#E2E8F0] accent-[#011F7B]"
                  />
                  Verified
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor={`domain-owner-${entry.id}`}
                    className="block text-[11px] font-medium text-[#64748B]"
                  >
                    Accountable Office
                  </label>
                  <input
                    id={`domain-owner-${entry.id}`}
                    type="text"
                    value={entry.owner}
                    onChange={(e) =>
                      onUpdateDomainOwner(entry.id, { owner: e.target.value })
                    }
                    className="mt-0.5 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`domain-channel-${entry.id}`}
                    className="block text-[11px] font-medium text-[#64748B]"
                  >
                    Source Channel
                  </label>
                  <input
                    id={`domain-channel-${entry.id}`}
                    type="text"
                    value={entry.channel}
                    onChange={(e) =>
                      onUpdateDomainOwner(entry.id, { channel: e.target.value })
                    }
                    className="mt-0.5 w-full rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
});
