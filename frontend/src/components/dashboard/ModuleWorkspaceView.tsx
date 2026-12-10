"use client";

import Link from "next/link";
import { ArrowLeft, Layers, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import {
  useAcadIQControlState,
  type ModuleRolloutStatus,
} from "@/lib/admin/controlStore";
import type { PlatformModuleEntry } from "@/data/modulesRegistry";

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const MODULE_STATUS_BADGE: Record<
  ModuleRolloutStatus,
  { tone: BadgeTone; label: string; summary: string }
> = {
  live: {
    tone: "on_track",
    label: "Live",
    summary: "Active in the Institutional Data Layer and synced to Executive Overview.",
  },
  queued: {
    tone: "watch",
    label: "Queued Next",
    summary:
      "Module 01 (Institutional Overview) is live in this release; this workspace will connect to the shared Go master data layer in the upcoming module rollout.",
  },
  maintenance: {
    tone: "at_risk",
    label: "Maintenance",
    summary:
      "Temporarily paused by Platform Administration while validation rules or connectors are being recalibrated.",
  },
};

export interface ModuleWorkspaceViewProps {
  moduleEntry: PlatformModuleEntry;
}

/**
 * Client workspace view for Modules 02–15 reflecting live rollout status,
 * accountable owner, and notes managed in the Admin Control Center.
 */
export function ModuleWorkspaceView({ moduleEntry }: ModuleWorkspaceViewProps) {
  const { state, hasPersistedOverrides } = useAcadIQControlState();
  const controlledModule = state.modules.find((m) => m.id === moduleEntry.id);

  const effectiveStatus: ModuleRolloutStatus =
    hasPersistedOverrides && controlledModule
      ? controlledModule.status
      : "queued";
  const effectiveOwner =
    hasPersistedOverrides && controlledModule
      ? controlledModule.owner
      : "Platform Rollout Lead";
  const effectiveNotes =
    hasPersistedOverrides && controlledModule
      ? controlledModule.notes
      : moduleEntry.subtitle;

  const badgeMeta = MODULE_STATUS_BADGE[effectiveStatus];

  return (
    <section
      aria-label={`${moduleEntry.title} workspace`}
      className="bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden"
    >
      <div className="h-[3px] w-full bg-[#154CB3]" aria-hidden="true" />

      <div className="p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border border-[#154CB3]/20 bg-[#011F7B]/8 px-3 py-1 font-mono text-xs font-semibold tabular-nums text-[#011F7B] ${CLAY_SHADOW}`}
              >
                <Layers className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
                Module {moduleEntry.code}
              </span>
              <StatusBadge
                status={badgeMeta.tone}
                label={badgeMeta.label}
                className={CLAY_SHADOW}
              />
              <span className="text-xs font-medium text-[#64748B]">
                Owner: <strong className="text-[#0F172A]">{effectiveOwner}</strong>
              </span>
            </div>

            <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
              {moduleEntry.title} Workspace
            </h2>

            <p className="max-w-lg text-sm leading-relaxed text-[#64748B]">
              {effectiveNotes} {badgeMeta.summary}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              href="/dashboard/admin"
              className="inline-flex items-center gap-2 rounded-full border border-[#E2E8F0] bg-[#FFFFFF]/90 px-4 py-2.5 text-sm font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
            >
              <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              Configure in Admin
            </Link>
            <Link
              href="/dashboard"
              className={`inline-flex items-center gap-2 rounded-full bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] ${CLAY_SHADOW}`}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to 01 Overview
            </Link>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2 border-t border-[#E2E8F0] pt-4 text-xs text-[#64748B]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#154CB3]" aria-hidden="true" />
          <span>
            Backed by the unified Institutional Data Layer &bull; 15 / 15 modules
            registered in navigation
          </span>
        </div>
      </div>
    </section>
  );
}

export default ModuleWorkspaceView;
