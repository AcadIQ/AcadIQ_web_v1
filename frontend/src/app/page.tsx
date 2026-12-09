import Link from "next/link";
import Navbar from "@/components/Navbar";
import HeroWorkedExample from "@/components/HeroWorkedExample";
import FrameworkCrosswalk from "@/components/FrameworkCrosswalk";
import ArchitectureAndValidation from "@/components/ArchitectureAndValidation";
import ModulesGrid from "@/components/ModulesGrid";
import EffortAndGovernance from "@/components/EffortAndGovernance";
import { HERO_STATS } from "@/data/acadiqData";
import { ArrowRight, CheckCircle2, ShieldCheck } from "lucide-react";

const SUPPORTED_FRAMEWORKS = [
  "NAAC 2024 DVV",
  "IQAC AQAR",
  "NIRF 2025",
  "THE Sustainability Impact",
  "QS Sustainability",
  "UI GreenMetric",
  "AASHE STARS",
];

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <Navbar />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-gradient-to-b from-white via-slate-50 to-slate-50 pt-14 pb-20 sm:pt-20 sm:pb-24">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-center gap-12 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                  Unified Higher-Education Institutional Intelligence
                </div>

                <h1 className="mt-5 text-4xl font-bold tracking-tight text-slate-950 sm:text-5xl lg:leading-[1.1]">
                  Record every institutional fact once.{" "}
                  <span className="text-blue-700">
                    Derive every framework indicator.
                  </span>
                </h1>

                <p className="mt-5 text-base leading-relaxed text-slate-600 sm:text-lg">
                  Universities submit overlapping figures across NAAC, NIRF,
                  AQAR, and sustainability rankings—often with conflicting
                  definitions. AcadIQ captures atomic data elements, validates
                  them across five gates, links traceable evidence, and computes
                  every submission via versioned rules.
                </p>

                <div className="mt-7 flex flex-wrap items-center gap-3.5">
                  <Link
                    href="/dashboard"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#011F7B] px-5 py-3 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#154CB3]"
                  >
                    Open Institutional Overview
                    <ArrowRight className="h-4 w-4 text-[#FFBA09]" />
                  </Link>
                  <a
                    href="#frameworks"
                    className="inline-flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-5 py-3 text-sm font-semibold text-[#0F172A] transition-colors hover:bg-slate-100"
                  >
                    View Framework Crosswalk
                  </a>
                </div>

                <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Single Source of Truth
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Versioned Derivation Rules
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    Human-Approved AI Drafts
                  </span>
                </div>
              </div>

              <div className="lg:col-span-6">
                <HeroWorkedExample />
              </div>
            </div>

            {/* Framework Strip */}
            <div className="mt-16 border-t border-slate-200/90 pt-8">
              <p className="text-center text-xs font-semibold uppercase tracking-wider text-slate-400">
                Built around Indian & Global Accreditation, Ranking, and ESG
                Frameworks
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                {SUPPORTED_FRAMEWORKS.map((fw) => (
                  <span
                    key={fw}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-2xs"
                  >
                    {fw}
                  </span>
                ))}
              </div>
            </div>

            {/* Key Quantitative Highlights from Paper */}
            <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {HERO_STATS.map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                >
                  <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {stat.value}
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-800">
                    {stat.label}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{stat.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <FrameworkCrosswalk />
        <ArchitectureAndValidation />
        <ModulesGrid />
        <EffortAndGovernance />
      </main>

      <footer className="border-t border-slate-800 bg-slate-950 py-10 text-slate-400">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 sm:flex-row sm:items-center sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-white">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-white">AcadIQ</div>
              <div className="text-xs text-slate-400">
                Unified Institutional Intelligence for Accreditation, Ranking &
                ESG
              </div>
            </div>
          </div>

          <div className="text-xs text-slate-500">
            Frontend Landing v1 • Ready for Dashboard Modules & Institutional
            Data Connectors
          </div>
        </div>
      </footer>
    </div>
  );
}
