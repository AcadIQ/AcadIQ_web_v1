import { Suspense } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AccreditationQualityView } from "@/components/dashboard/accreditation/AccreditationQualityView";
import { CurriculumIntelligenceView } from "@/components/dashboard/curriculum/CurriculumIntelligenceView";
import { EsgSustainabilityView } from "@/components/dashboard/esg/EsgSustainabilityView";
import { ExaminationQualityView } from "@/components/dashboard/examination/ExaminationQualityView";
import { FacultyIntelligenceView } from "@/components/dashboard/faculty/FacultyIntelligenceView";
import { ModuleWorkspaceView } from "@/components/dashboard/ModuleWorkspaceView";
import { PlacementEmployabilityView } from "@/components/dashboard/placement/PlacementEmployabilityView";
import { RankingIntelligenceView } from "@/components/dashboard/ranking/RankingIntelligenceView";
import { ResearchInnovationView } from "@/components/dashboard/research/ResearchInnovationView";
import { StudentIntelligenceView } from "@/components/dashboard/students/StudentIntelligenceView";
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

const MODULE_VIEW_CONFIG: Record<
  string,
  {
    moduleEyebrow: string;
    title?: string;
    subtitle: string;
    renderView: () => React.ReactNode;
  }
> = {
  "accreditation-quality": {
    moduleEyebrow: "ACCREDITATION",
    subtitle:
      "Multi-framework accreditation management — NAAC, NBA, IQAC, SSR, AQAR and IIQA, organised by criterion, evidence and gap",
    renderView: () => <AccreditationQualityView />,
  },
  "ranking-intelligence": {
    moduleEyebrow: "RANKING",
    subtitle:
      "NIRF readiness by pillar with peer benchmarking, tracked continuously instead of compiled once a year",
    renderView: () => <RankingIntelligenceView />,
  },
  "esg-sustainability": {
    moduleEyebrow: "ESG",
    subtitle:
      "Environmental, Social and Governance indicators with SDG mapping, drawn from the same verified data layer",
    renderView: () => <EsgSustainabilityView />,
  },
  "research-innovation": {
    moduleEyebrow: "RESEARCH",
    subtitle:
      "Publications, citations, patents, funded projects, consultancy, PhD output and start-ups in one verified feed",
    renderView: () => <ResearchInnovationView />,
  },
  "student-intelligence": {
    moduleEyebrow: "STUDENTS",
    subtitle:
      "Full student lifecycle from admission through placement and alumni, with dropout and performance risk flags",
    renderView: () => <StudentIntelligenceView />,
  },
  "faculty-intelligence": {
    moduleEyebrow: "FACULTY",
    subtitle:
      "Faculty strength, qualifications, workload, research productivity and professional development in one view",
    renderView: () => <FacultyIntelligenceView />,
  },
  "curriculum-intelligence": {
    moduleEyebrow: "CURRICULUM",
    subtitle:
      "Course–outcome–assessment mapping alongside industry-relevance and skill-gap analysis",
    renderView: () => <CurriculumIntelligenceView />,
  },
  "examination-quality": {
    moduleEyebrow: "EXAMINATION",
    title: "Examination & Academic Quality",
    subtitle:
      "Result trends, CO/PO attainment, and anomaly flags for unusual score patterns",
    renderView: () => <ExaminationQualityView />,
  },
  "placement-employability": {
    moduleEyebrow: "PLACEMENT",
    subtitle:
      "Placement KPIs and skill-gap analysis measured against current industry requirements",
    renderView: () => <PlacementEmployabilityView />,
  },
};

async function ModulePreviewContent({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  const { module: slug } = await params;
  const mod = getModuleBySlug(slug);

  if (!mod || mod.id === 1) {
    notFound();
  }

  const config = MODULE_VIEW_CONFIG[mod.slug];
  const moduleEyebrow = config ? config.moduleEyebrow : mod.eyebrow;
  const title = config?.title ?? mod.title;
  const subtitle = config ? config.subtitle : mod.subtitle;

  return (
    <DashboardShell
      activeModuleId={mod.id}
      moduleEyebrow={moduleEyebrow}
      title={title}
      subtitle={subtitle}
    >
      {config ? config.renderView() : <ModuleWorkspaceView moduleEntry={mod} />}
    </DashboardShell>
  );
}

export default function ModulePreviewPage({
  params,
}: {
  params: Promise<{ module: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-[#64748B]">
          Loading module...
        </div>
      }
    >
      <ModulePreviewContent params={params} />
    </Suspense>
  );
}
