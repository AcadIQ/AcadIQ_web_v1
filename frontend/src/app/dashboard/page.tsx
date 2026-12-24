import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { InstitutionalOverviewView } from "@/components/dashboard/overview/InstitutionalOverviewView";

export const metadata: Metadata = {
  title: "Module 01 · Institutional Overview | AcadIQ",
  description:
    "Executive command centre — overall performance, readiness & compliance scorecards across every reporting framework.",
};

export default function InstitutionalOverviewPage() {
  return (
    <DashboardShell
      activeModuleId={1}
      moduleEyebrow="OVERVIEW"
      title="Institutional Overview"
      subtitle="Executive command centre — overall performance, readiness & compliance scorecards across every reporting framework"
      institutionName="AcadIQ University"
      briefLabel="Executive Brief"
      dataLayerStatus="Live Data Layer"
    >
      <InstitutionalOverviewView />
    </DashboardShell>
  );
}
