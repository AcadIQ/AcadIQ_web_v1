import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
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

  return (
    <DashboardShell
      activeModuleId={mod.id}
      moduleEyebrow={mod.eyebrow}
      title={mod.title}
      subtitle={mod.subtitle}
    >
      <ModuleWorkspaceView moduleEntry={mod} />
    </DashboardShell>
  );
}
