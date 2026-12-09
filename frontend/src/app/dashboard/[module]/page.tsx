import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, Layers, ShieldCheck } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { Card } from "@/components/ui/Card";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { PLATFORMS_MODULES, getModuleBySlug } from "@/data/modulesRegistry";

export function generateStaticParams() {
  return PLATFORMS_MODULES.filter((mod) => mod.id !== 1).map((mod) => ({
    module: mod.slug,
  }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ module: string }>;
}): Promise<Metadata> {
  const { module: slug } = await params;
  const mod = getModuleBySlug(slug);
  if (!mod) {
    return { title: "Module Not Found | AcadIQ" };
  }

  return {
    title: `Module ${mod.code} · ${mod.title} | AcadIQ`,
    description: mod.subtitle,
  };
}

export default async function ModulePreviewPage({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  const { module: slug } = await params;
  const mod = getModuleBySlug(slug);

  if (!mod || mod.id === 1) {
    notFound();
  }

  return (
    <DashboardShell
      activeModuleId={mod.id}
      moduleEyebrow={mod.eyebrow}
      title={mod.title}
      subtitle={mod.subtitle}
    >
      <Card accentColor="blue" className="p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#011F7B]/8 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-[#011F7B]">
                <Layers className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
                Module {mod.code}
              </span>
              <StatusBadge status="watch" label="Queued Next" />
            </div>

            <h2 className="text-xl font-bold tracking-tight text-[#0F172A]">
              {mod.title} Workspace
            </h2>

            <p className="max-w-lg text-sm leading-relaxed text-[#64748B]">
              {mod.subtitle} Module 01 (Institutional Overview) is live in this
              release; this workspace will connect to the shared Go master data
              layer in the upcoming module rollout.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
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
      </Card>
    </DashboardShell>
  );
}
