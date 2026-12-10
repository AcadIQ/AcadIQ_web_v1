import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AccreditationQualityView } from "@/components/dashboard/accreditation/AccreditationQualityView";
import { ModuleWorkspaceView } from "@/components/dashboard/ModuleWorkspaceView";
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

  const isAccreditationQuality = mod.slug === "accreditation-quality";
  const moduleEyebrow = isAccreditationQuality ? "ACCREDITATION" : mod.eyebrow;
  const subtitle = isAccreditationQuality
    ? "Multi-framework accreditation management — NAAC, NBA, IQAC, SSR, AQAR and IIQA, organised by criterion, evidence and gap"
    : mod.subtitle;

  return (
    <DashboardShell
      activeModuleId={mod.id}
      moduleEyebrow={moduleEyebrow}
      title={mod.title}
      subtitle={subtitle}
    >
      {isAccreditationQuality ? (
        <AccreditationQualityView />
      ) : (
        <ModuleWorkspaceView moduleEntry={mod} />
      )}
    </DashboardShell>
  );
}
