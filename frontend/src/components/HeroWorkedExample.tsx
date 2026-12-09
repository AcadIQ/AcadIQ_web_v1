"use client";

import { useState } from "react";
import {
  Database,
  CheckCircle2,
  GitBranch,
  FileCheck2,
  AlertTriangle,
  Lock,
} from "lucide-react";

type DemoTab = "elements" | "validation" | "rules";

export default function HeroWorkedExample() {
  const [activeTab, setActiveTab] = useState<DemoTab>("elements");

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-200/60 overflow-hidden">
      {/* Window chrome */}
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
          <span className="ml-2 font-mono text-xs font-medium text-slate-500">
            element://faculty-student-ratio
          </span>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
          <CheckCircle2 className="h-3 w-3" />
          Verified Lineage
        </span>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 border-b border-slate-200 bg-white text-xs font-semibold">
        <button
          type="button"
          onClick={() => setActiveTab("elements")}
          className={`flex items-center justify-center gap-1.5 py-3 px-2 border-b-2 transition-colors ${
            activeTab === "elements"
              ? "border-blue-600 text-blue-700 bg-blue-50/40"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <Database className="h-3.5 w-3.5" />
          1. Atomic Elements
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("validation")}
          className={`flex items-center justify-center gap-1.5 py-3 px-2 border-b-2 transition-colors ${
            activeTab === "validation"
              ? "border-blue-600 text-blue-700 bg-blue-50/40"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <FileCheck2 className="h-3.5 w-3.5" />
          2. 5-Level Checks
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("rules")}
          className={`flex items-center justify-center gap-1.5 py-3 px-2 border-b-2 transition-colors ${
            activeTab === "rules"
              ? "border-blue-600 text-blue-700 bg-blue-50/40"
              : "border-transparent text-slate-500 hover:text-slate-800"
          }`}
        >
          <GitBranch className="h-3.5 w-3.5" />
          3. Derived Outputs
        </button>
      </div>

      {/* Content */}
      <div className="p-5 space-y-4">
        {activeTab === "elements" && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              AcadIQ never stores a single hardcoded ratio. It ingests verified
              atomic records once from domain owners:
            </p>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  HRMS Teacher Records
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  Owner: HR Cell
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-lg bg-white p-2 border border-slate-200/80">
                  <div className="text-slate-500">Full-time Faculty</div>
                  <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    412
                  </div>
                </div>
                <div className="rounded-lg bg-white p-2 border border-slate-200/80">
                  <div className="text-slate-500">PhD Qualified</div>
                  <div className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    328 (79.6%)
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  SIS Student Counts by Programme
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  Owner: Registrar
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-white p-2 border border-slate-200/80">
                  <div className="text-slate-500">Sanctioned</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    6,400
                  </div>
                </div>
                <div className="rounded-lg bg-white p-2 border border-slate-200/80">
                  <div className="text-slate-500">Enrolled</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    6,180
                  </div>
                </div>
                <div className="rounded-lg bg-white p-2 border border-slate-200/80">
                  <div className="text-slate-500">Doctoral</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    460
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === "validation" && (
          <div className="space-y-2.5">
            <p className="text-xs text-slate-500">
              Sequential quality gates execute before any framework rule runs:
            </p>
            <div className="space-y-2 text-xs">
              <div className="flex items-start justify-between rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                <div>
                  <div className="font-semibold text-slate-900">
                    L3 • Cross-System Agreement
                  </div>
                  <div className="text-slate-600">
                    HRMS (412) matches ERP payroll count (412)
                  </div>
                </div>
                <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                  PASS
                </span>
              </div>
              <div className="flex items-start justify-between rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                <div>
                  <div className="font-semibold text-slate-900">
                    L4 • Historical Consistency
                  </div>
                  <div className="text-slate-600">
                    Enrolment +3.1% YoY within expected cohort band
                  </div>
                </div>
                <span className="rounded bg-emerald-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-800">
                  PASS
                </span>
              </div>
              <div className="flex items-start justify-between rounded-lg border border-amber-200 bg-amber-50/60 p-2.5">
                <div>
                  <div className="font-semibold text-slate-900 flex items-center gap-1">
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                    L5 • Evidence Sufficiency
                  </div>
                  <div className="text-slate-600">
                    410 / 412 appointment letters linked • 2 pending HR sign-off
                  </div>
                </div>
                <span className="rounded bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-800">
                  REVIEW
                </span>
              </div>
            </div>
          </div>
        )}

        {activeTab === "rules" && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Versioned rule layer derives separate framework indicators from
              the same verified facts:
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-blue-100 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-800">
                    NAAC 2.2.2
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    rule_v2024.1
                  </span>
                </div>
                <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  15.0 : 1
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  Enrolled UG/PG (6,180) ÷ full-time teachers (412) for
                  preceding year.
                </p>
              </div>

              <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="rounded bg-indigo-100 px-2 py-0.5 font-mono text-[11px] font-bold text-indigo-800">
                    NIRF FSR
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">
                    rule_v2025.2
                  </span>
                </div>
                <div className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  16.6 : 1
                </div>
                <p className="mt-1 text-[11px] text-slate-600">
                  Sanctioned intake (6,400) + doctoral scholars (460) ÷ eligible
                  faculty (412).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-[11px] text-slate-200">
              <Lock className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>
                When NIRF updates a formula, only the rule version changes—and
                AcadIQ diffs every impacted metric automatically.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
