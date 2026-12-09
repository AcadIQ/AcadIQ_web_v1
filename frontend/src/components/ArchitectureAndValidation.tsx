"use client";

import { useState } from "react";
import {
  ARCHITECTURE_LAYERS,
  VALIDATION_LEVELS,
  EVIDENCE_LIFECYCLE,
} from "@/data/acadiqData";
import {
  Layers,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  FileWarning,
  ArrowRight,
  UserCheck,
} from "lucide-react";

export default function ArchitectureAndValidation() {
  const [activeLevel, setActiveLevel] = useState<number>(1);
  const currentLevel =
    VALIDATION_LEVELS.find((l) => l.level === activeLevel) ??
    VALIDATION_LEVELS[0];

  return (
    <>
      {/* Four-Layer Architecture */}
      <section
        id="architecture"
        className="border-t border-slate-200 bg-slate-50 py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              <Layers className="h-3.5 w-3.5" />
              Four-Layer Architecture
            </div>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              From seven ingestion channels to audited human approval
            </h2>
            <p className="mt-3 text-base leading-relaxed text-slate-600">
              AcadIQ separates institutional data acquisition from framework
              formulas. Layer 3 stores atomic facts, definitions, and lineage;
              Layer 4 computes indicators, scores gaps, and drafts cited text.
            </p>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {ARCHITECTURE_LAYERS.map((layer) => (
              <div
                key={layer.layer}
                className={`flex flex-col justify-between rounded-2xl border p-6 shadow-xs transition-shadow hover:shadow-md ${layer.accent}`}
              >
                <div>
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${layer.badge}`}
                  >
                    {layer.layer}
                  </span>
                  <h3 className="mt-3 text-lg font-bold text-slate-900">
                    {layer.title}
                  </h3>
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    {layer.subtitle}
                  </p>
                  <ul className="mt-4 space-y-2.5 text-xs text-slate-700">
                    {layer.items.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5-Level Validation & 6-Step Evidence Lifecycle */}
      <section
        id="validation"
        className="border-t border-slate-200 bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
            {/* Left: 5-Level Sequential Validation */}
            <div className="lg:col-span-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                <ShieldAlert className="h-3.5 w-3.5" />
                Five-Level Validation Pipeline
              </div>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
                Cheap structural checks run first. Missing lineage blocks
                approval.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Every incoming element must pass one level before moving to the
                next, catching format errors and cross-system mismatches before
                submissions are compiled.
              </p>

              <div className="mt-6 space-y-2.5">
                {VALIDATION_LEVELS.map((lvl) => {
                  const isActive = lvl.level === activeLevel;
                  return (
                    <button
                      key={lvl.level}
                      type="button"
                      onClick={() => setActiveLevel(lvl.level)}
                      className={`w-full rounded-xl border p-4 text-left transition-all ${
                        isActive
                          ? "border-blue-600 bg-blue-50/50 shadow-xs"
                          : "border-slate-200 bg-white hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <span
                            className={`flex h-7 w-7 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                              isActive
                                ? "bg-blue-600 text-white"
                                : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            L{lvl.level}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {lvl.name}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">
                          {lvl.costOrder}
                        </span>
                      </div>
                      {isActive && (
                        <div className="mt-3 space-y-2 border-t border-blue-200/70 pt-3 text-xs">
                          <p className="text-slate-700">{lvl.rule}</p>
                          <div className="rounded-lg bg-white px-3 py-2 font-mono text-[11px] text-slate-800 border border-slate-200">
                            Example catch: {lvl.example}
                          </div>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 text-xs text-slate-500">
                Selected Gate: <strong className="text-slate-800">Level {currentLevel.level} — {currentLevel.name}</strong>
              </div>
            </div>

            {/* Right: Confidence Labels + 6-Step Evidence Lifecycle */}
            <div className="space-y-6 lg:col-span-5">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-6">
                <h3 className="text-base font-bold text-slate-900">
                  Confidence & Verification Labels
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Only <span className="font-semibold text-emerald-700">Verified</span> elements may enter an AI-drafted narrative report.
                </p>

                <div className="mt-4 space-y-3 text-xs">
                  <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-white p-3">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
                    <div>
                      <div className="font-bold text-emerald-800">Verified</div>
                      <p className="text-slate-600 mt-0.5">
                        From a system of record passing all 5 checks, or entered
                        manually and approved by the accountable domain owner.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-white p-3">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                    <div>
                      <div className="font-bold text-amber-800">
                        Needs Review
                      </div>
                      <p className="text-slate-600 mt-0.5">
                        Uploaded manually, low OCR confidence, or failed a
                        validation gate. Routed to side-by-side reviewer UI.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-white p-3">
                    <FileWarning className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                    <div>
                      <div className="font-bold text-rose-800">Unverified</div>
                      <p className="text-slate-600 mt-0.5">
                        No supporting evidence attached or missing lineage.
                        Hard-blocked from report generation.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-slate-900 p-6 text-white">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold">
                    6-Step Evidence Lifecycle
                  </h3>
                  <UserCheck className="h-4 w-4 text-emerald-400" />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Built-in oversight: reviewers view source PDFs beside
                  extracted values, and approved samples are re-checked each
                  cycle.
                </p>

                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  {EVIDENCE_LIFECYCLE.map((item) => (
                    <div
                      key={item.step}
                      className="rounded-xl border border-slate-800 bg-slate-800/60 p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[10px] font-bold text-blue-400">
                          STEP {item.step}
                        </span>
                        <ArrowRight className="h-3 w-3 text-slate-500" />
                      </div>
                      <div className="mt-1 text-xs font-semibold text-white">
                        {item.title}
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-400">
                        {item.detail}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
