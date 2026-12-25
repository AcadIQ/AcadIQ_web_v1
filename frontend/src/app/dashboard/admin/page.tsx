import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AdminControlCenterView } from "@/components/dashboard/admin/AdminControlCenterView";

export const metadata: Metadata = {
  title: "Platform Control Center | AcadIQ Admin",
  description:
    "Add people, choose who is an admin, and enable or disable accounts.",
};

export default function AdminControlCenterPage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION"
      title="Platform Control Center"
      subtitle="Add people, choose who is an admin, and enable or disable accounts."
      requireAdmin
    >
      <AdminControlCenterView />
    </DashboardShell>
  );
}
