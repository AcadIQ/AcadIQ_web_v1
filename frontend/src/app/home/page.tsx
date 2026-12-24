"use client";

import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { WorkspaceContent } from "@/components/dashboard/home/WorkspaceContent";
import { getRoleLabel } from "@/lib/roles";

export default function HomePage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ROLE WORKSPACE"
      title={(role) => `${getRoleLabel(role)} Home`}
      subtitle="Scoped institutional workspace for your current role."
    >
      <WorkspaceContent />
    </DashboardShell>
  );
}
