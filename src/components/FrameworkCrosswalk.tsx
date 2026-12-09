"use client";

import { useState } from "react";
import { INDICATOR_MAPPINGS, type FrameworkMappingRow } from "@/data/acadiqData";
import { ArrowLeftRight, Info } from "lucide-react";

type CategoryFilter = "All" | FrameworkMappingRow["category"];

const CATEGORIES: CategoryFilter[] = [
  "All",
  "Academic",
  "Research",
  "Finance & Support",
  "ESG & Inclusion",
];

export default function FrameworkCrosswalk() {
  const [filter, setFilter] = useState<CategoryFilter>("All");
  const [selectedId, setSelectedId] = useState<string>(INDICATOR_MAPPINGS[0].id);

  const visibleRows =
    filter === "All"
      ? INDICATOR_MAPPINGS
      : INDICATOR_MAPPINGS.filter((r) => r.category === filter);

  const activeRow =
    INDICATOR_MAPPINGS.find((r) => r.id === selectedId) ?? visibleRows[0];

  return (
    <section id="frameworks" className="border-t border-slate-200 bg-white py-20 sm:py-24">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Indicator-Level Mapping (NAAC 2024 DVV • NIRF 2025 • ESG)
          </div>
          <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Why one stored figure breaks across frameworks
          </h2>
          <p className="mt-3 text-base leading-relaxed text-slate-600">
            15 of 57 NAAC DVV items (26%) and 10 of 17 NIRF sub-parameters share
            an underlying institutional fact—yet each body defines denominators,
            time windows, and inclusions differently. AcadIQ stores the atomic
            element and reconciles definitions in a versioned rule layer.
          </p>
        </div>

        {/* Category Filter */}
        <div className="mt-8 flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilter(cat)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                filter === cat
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Interactive Split Table + Detail Card */}
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          <div className="overflow-hidden rounded-2xl border border-slate-200 lg:col-span-8">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Data Element</th>
                    <th className="px-4 py-3">NAAC (2024 DVV)</th>
                    <th className="px-4 py-3">NIRF (2025)</th>
                    <th className="px-4 py-3">ESG / Sustainability</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {visibleRows.map((row) => {
                    const isSelected = activeRow?.id === row.id;
                    return (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedId(row.id)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-blue-50/70"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <td className="px-4 py-3.5 font-semibold text-slate-900">
                          {row.element}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-slate-600">
                          {row.naac}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs text-slate-600">
                          {row.nirf}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600">
                          {row.esg}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {activeRow && (
            <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-slate-900 p-6 text-white lg:col-span-4">
              <div>
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-blue-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300">
                    {activeRow.category}
                  </span>
                  <Info className="h-4 w-4 text-slate-400" />
                </div>
                <h3 className="mt-4 text-xl font-bold">{activeRow.element}</h3>

                <div className="mt-5 space-y-3 text-xs">
                  <div className="rounded-xl bg-slate-800/80 p-3 border border-slate-700/80">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      NAAC Metric Reference
                    </div>
                    <div className="mt-1 font-medium text-slate-100">
                      {activeRow.naac}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-800/80 p-3 border border-slate-700/80">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      NIRF Sub-Parameter
                    </div>
                    <div className="mt-1 font-medium text-slate-100">
                      {activeRow.nirf}
                    </div>
                  </div>
                  <div className="rounded-xl bg-blue-950/60 p-3.5 border border-blue-800/60">
                    <div className="font-mono text-[10px] uppercase tracking-wider text-blue-300">
                      How Definitions Differ
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-200">
                      {activeRow.difference}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-6 border-t border-slate-800 pt-4 text-[11px] text-slate-400">
                Click any row in the crosswalk table to inspect how AcadIQ’s
                rule layer prevents cross-submission contradictions.
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
