import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { InstitutionalOverviewView } from "@/components/dashboard/overview/InstitutionalOverviewView";
import { getInstitutionalOverview } from "@/lib/api/overview";

export const metadata: Metadata = {
  title: "Module 01 · Institutional Overview | AcadIQ",
  description:
    "Executive command centre — overall performance, readiness & compliance scorecards across every reporting framework.",
};

export default async function InstitutionalOverviewPage() {
  const overview = await getInstitutionalOverview();

  return (
    <DashboardShell
      activeModuleId={1}
      moduleEyebrow="OVERVIEW"
      title="Institutional Overview"
      subtitle="Executive command centre — overall performance, readiness & compliance scorecards across every reporting framework"
      institutionName={overview.institutionName}
      briefLabel="Confidential working brief"
      dataLayerStatus={overview.dataLayerStatus}
    >
      <InstitutionalOverviewView data={overview} />
    </DashboardShell>
  );
}
