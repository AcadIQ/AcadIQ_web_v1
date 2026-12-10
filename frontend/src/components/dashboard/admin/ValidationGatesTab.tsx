"use client";

import { memo } from "react";
import { Play, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type {
  ValidationGateControl,
  ValidationGateMode,
} from "@/lib/admin/controlStore";

export interface ValidationGatesTabProps {
  gates: ValidationGateControl[];
  onUpdateGate: (
    level: number,
    patch: Partial<Pick<ValidationGateControl, "enabled" | "mode" | "passRatePct">>,
  ) => void;
  onRunSweep: () => void;
}

/**
 * Controls for the 5-level sequential quality pipeline (Format, Plausibility,
 * Cross-System Agreement, Historical Consistency, Evidence Sufficiency).
 */
export const ValidationGatesTab = memo(function ValidationGatesTab({
  gates,
  onUpdateGate,
  onRunSweep,
}: ValidationGatesTabProps) {
  return (
    <Card accentColor="primary">
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
            aria-hidden="true"
          >
            <ShieldCheck className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              5-Level Sequential Validation Pipeline
            </h2>
            <p className="text-xs text-[#64748B]">
              Configure blocking gates vs advisory checks before verified
              elements enter reporting derivations
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRunSweep}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFBA09] px-3.5 py-2 text-xs font-bold text-[#011F7B] shadow-xs transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#011F7B]"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          Run 5-Level Sweep
        </button>
      </div>

      <div className="divide-y divide-[#E2E8F0]">
        {gates.map((gate) => (
          <div
            key={gate.level}
            className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center"
          >
            <div className="lg:col-span-6 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#011F7B] font-mono text-xs font-bold text-white tabular-nums">
                  L{gate.level}
                </span>
                <span className="text-sm font-semibold text-[#0F172A]">
                  {gate.name}
                </span>
                <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px] font-medium text-[#64748B]">
                  {gate.costOrder}
                </span>
                <StatusBadge
                  status={
                    !gate.enabled
                      ? "at_risk"
                      : gate.mode === "blocking"
                        ? "on_track"
                        : "watch"
                  }
                  label={
                    !gate.enabled
                      ? "Disabled"
                      : gate.mode === "blocking"
                        ? "Blocking"
                        : "Advisory"
                  }
                />
              </div>
              <p className="text-xs text-[#64748B] leading-relaxed">
                {gate.rule}
              </p>
              <p className="text-[11px] text-[#154CB3]">
                Example trigger: {gate.example}
              </p>
            </div>

            <div className="lg:col-span-3 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#64748B]">Pass Rate</span>
                <span className="font-mono font-semibold text-[#011F7B] tabular-nums">
                  {gate.passRatePct}%
                </span>
              </div>
              <input
                type="range"
                aria-label={`Level ${gate.level} pass rate`}
                min={50}
                max={100}
                value={gate.passRatePct}
                onChange={(e) =>
                  onUpdateGate(gate.level, {
                    passRatePct: Number(e.target.value),
                  })
                }
                className="w-full accent-[#011F7B] cursor-pointer"
              />
            </div>

            <div className="lg:col-span-3 flex flex-wrap items-center justify-start lg:justify-end gap-3">
              <select
                aria-label={`Enforcement mode for Level ${gate.level}`}
                value={gate.mode}
                onChange={(e) =>
                  onUpdateGate(gate.level, {
                    mode: e.target.value as ValidationGateMode,
                  })
                }
                className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
              >
                <option value="blocking">Blocking Gate</option>
                <option value="advisory">Advisory Flag</option>
              </select>

              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] cursor-pointer">
                <input
                  type="checkbox"
                  aria-label={`Enable Level ${gate.level}`}
                  checked={gate.enabled}
                  onChange={(e) =>
                    onUpdateGate(gate.level, { enabled: e.target.checked })
                  }
                  className="h-4 w-4 rounded border-[#E2E8F0] accent-[#011F7B]"
                />
                Enabled
              </label>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
});
