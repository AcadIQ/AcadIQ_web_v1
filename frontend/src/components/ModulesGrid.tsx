"use client";

import { useState } from "react";
import { PLATFORM_MODULES, type PlatformModule } from "@/data/acadiqData";
import { LayoutGrid } from "lucide-react";

type ModuleCategory = "All" | PlatformModule["category"];

const FILTERS: ModuleCategory[] = [
  "All",
  "Core Intelligence",
  "Domain Modules",
  "Cross-Cutting",
];

export default function ModulesGrid() {
  const [selectedCategory, setSelectedCategory] =
    useState<ModuleCategory>("All");

  const filteredModules =
    selectedCategory === "All"
      ? PLATFORM_MODULES
      : PLATFORM_MODULES.filter((m) => m.category === selectedCategory);

  return (
    <section
      id="modules"
      className="border-t border-slate-200 bg-slate-50 py-20 sm:py-24"
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">
              <LayoutGrid className="h-3.5 w-3.5" />
              15 Platform Modules
            </div>
            <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
              Every framework section traced to an operational module
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Eleven domain modules mirror institutional functions—from research
              and faculty to placements and ESG—supported by four cross-cutting
              intelligence layers.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {FILTERS.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                  selectedCategory === cat
                    ? "bg-slate-900 text-white shadow-xs"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredModules.map((mod) => (
            <div
              key={mod.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 transition-all hover:border-blue-300 hover:shadow-md"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-slate-400">
                    #{String(mod.id).padStart(2, "0")}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      mod.category === "Cross-Cutting"
                        ? "bg-indigo-50 text-indigo-700"
                        : mod.category === "Core Intelligence"
                          ? "bg-blue-50 text-blue-700"
                          : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {mod.category}
                  </span>
                </div>
                <h3 className="mt-3 text-base font-bold text-slate-900">
                  {mod.name}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {mod.description}
                </p>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-[11px]">
                <div>
                  <div className="text-slate-400">NAAC</div>
                  <div className="font-mono font-semibold text-slate-800 truncate">
                    {mod.naacCriterion}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">NIRF</div>
                  <div className="font-mono font-semibold text-slate-800 truncate">
                    {mod.nirfGroup}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">ESG</div>
                  <div className="font-mono font-semibold text-slate-800 truncate">
                    {mod.sustainability}
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
