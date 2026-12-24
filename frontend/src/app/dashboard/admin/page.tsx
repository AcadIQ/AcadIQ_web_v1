import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AdminControlCenterView } from "@/components/dashboard/admin/AdminControlCenterView";

export const metadata: Metadata = {
  title: "Platform Control Center | AcadIQ Admin",
  description:
    "Unified administration console for institutional settings, overview KPIs, framework readiness, observations, modules, domain owners, and 5-level validation gates.",
};

export default function AdminControlCenterPage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION"
      title="Platform Control Center"
      subtitle="Manage institutional cycle settings, executive KPIs, framework readiness, observations, module rollouts, domain owners, and 5-level validation gates."
      requireAdmin
    >
      <AdminControlCenterView />
    </DashboardShell>
  );
}
