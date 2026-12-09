export interface PlatformModuleEntry {
  id: number;
  code: string;
  slug: string;
  eyebrow: string;
  title: string;
  navLabel: string;
  subtitle: string;
  href: string;
}

export const PLATFORMS_MODULES: PlatformModuleEntry[] = [
  {
    id: 1,
    code: "01",
    slug: "institutional-overview",
    eyebrow: "Executive Single-Pane Readiness",
    title: "Institutional Overview",
    navLabel: "Institutional Overview",
    subtitle:
      "Executive single-pane readiness status across NAAC accreditation, NIRF ranking, AQAR cycles, and ESG sustainability telemetry.",
    href: "/dashboard",
  },
  {
    id: 2,
    code: "02",
    slug: "accreditation-quality",
    eyebrow: "NAAC DVV & AQAR Readiness",
    title: "Accreditation & Quality",
    navLabel: "Accreditation & Quality",
    subtitle:
      "Tracks all 52 NAAC DVV quantitative metrics, 5 extended-profile indicators, and annual AQAR preparation workflows.",
    href: "/dashboard/accreditation-quality",
  },
  {
    id: 3,
    code: "03",
    slug: "ranking-intelligence",
    eyebrow: "NIRF Parameters & Sensitivity",
    title: "Ranking Intelligence",
    navLabel: "Ranking Intelligence",
    subtitle:
      "Monitors NIRF weighted parameter groups (TLR 0.30, RP 0.30, GO 0.20, OI 0.10, PR 0.10) and score sensitivity levers.",
    href: "/dashboard/ranking-intelligence",
  },
  {
    id: 4,
    code: "04",
    slug: "esg-sustainability",
    eyebrow: "SDG, QS & GreenMetric",
    title: "ESG & Sustainability",
    navLabel: "ESG & Sustainability",
    subtitle:
      "Unifies UN SDG 17 alignment, QS Sustainability environmental, social, and governance metrics, THE Impact, and UI GreenMetric.",
    href: "/dashboard/esg-sustainability",
  },
  {
    id: 5,
    code: "05",
    slug: "research-innovation",
    eyebrow: "Publications, Patents & Grants",
    title: "Research & Innovation",
    navLabel: "Research & Innovation",
    subtitle:
      "Reconciles UGC CARE, Scopus, and Web of Science publications, granted patents, sponsored research funding, and PhD completions.",
    href: "/dashboard/research-innovation",
  },
  {
    id: 6,
    code: "06",
    slug: "student-intelligence",
    eyebrow: "Enrolment, Diversity & Aid",
    title: "Student Intelligence",
    navLabel: "Student Intelligence",
    subtitle:
      "Manages sanctioned intake, actual enrolment ratios, regional and gender diversity aggregates, and scholarship beneficiary cohorts.",
    href: "/dashboard/student-intelligence",
  },
  {
    id: 7,
    code: "07",
    slug: "faculty-intelligence",
    eyebrow: "Cadre, PhD & Leadership",
    title: "Faculty Intelligence",
    navLabel: "Faculty Intelligence",
    subtitle:
      "Tracks regular faculty employment, workload share, doctoral qualifications, retention stability, and academic leadership ratios.",
    href: "/dashboard/faculty-intelligence",
  },
  {
    id: 8,
    code: "08",
    slug: "curriculum-intelligence",
    eyebrow: "Programmes & OBE Alignment",
    title: "Curriculum Intelligence",
    navLabel: "Curriculum Intelligence",
    subtitle:
      "Maps programme syllabus revisions, CBCS and NEP academic flexibility, value-added courses, and outcome-based education alignment.",
    href: "/dashboard/curriculum-intelligence",
  },
  {
    id: 9,
    code: "09",
    slug: "examination-quality",
    eyebrow: "Pass Rates & Graduation Outcomes",
    title: "Examination & Quality",
    navLabel: "Examination & Quality",
    subtitle:
      "Computes pass percentages and minimum-time graduation outcomes using framework-specific denominators across cohorts.",
    href: "/dashboard/examination-quality",
  },
  {
    id: 10,
    code: "10",
    slug: "placement-employability",
    eyebrow: "Offers, Progression & Salary",
    title: "Placement & Employability",
    navLabel: "Placement & Employability",
    subtitle:
      "Verifies campus placement offers, higher-studies progression records, and audited median salary trajectories.",
    href: "/dashboard/placement-employability",
  },
  {
    id: 11,
    code: "11",
    slug: "outreach-impact",
    eyebrow: "Extension & Regional Inclusion",
    title: "Outreach & Impact",
    navLabel: "Outreach & Impact",
    subtitle:
      "Catalogues extension activities, NSS and community initiatives, institutional MoUs, and regional inclusivity benchmarks.",
    href: "/dashboard/outreach-impact",
  },
  {
    id: 12,
    code: "12",
    slug: "governance-compliance",
    eyebrow: "DPDP Act 2023 & Ethics Audit",
    title: "Governance & Compliance",
    navLabel: "Governance & Compliance",
    subtitle:
      "Enforces DPDP Act 2023 data minimisation, role-based access controls, academic ethics logs, and statutory compliance audits.",
    href: "/dashboard/governance-compliance",
  },
  {
    id: 13,
    code: "13",
    slug: "evidence-repository",
    eyebrow: "Immutable Lineage & Vault",
    title: "Evidence Repository",
    navLabel: "Evidence Repository",
    subtitle:
      "Centralized immutable vault linking every institutional fact to geo-tagged photographs, signed PDFs, and audited ledgers.",
    href: "/dashboard/evidence-repository",
  },
  {
    id: 14,
    code: "14",
    slug: "ai-intelligence-layer",
    eyebrow: "OCR Extraction & 5-Level QA",
    title: "AI Intelligence Layer",
    navLabel: "AI Intelligence Layer",
    subtitle:
      "LayoutLM document extraction, Level 1–5 anomaly detection, cross-framework rule validation, and gap diagnostics.",
    href: "/dashboard/ai-intelligence-layer",
  },
  {
    id: 15,
    code: "15",
    slug: "report-factory",
    eyebrow: "Cited SSR, AQAR & ESG Drafts",
    title: "Report Factory",
    navLabel: "Report Factory",
    subtitle:
      "Generates citation-backed SSR, AQAR, NIRF, and ESG narrative drafts gated by mandatory human verification and sign-off.",
    href: "/dashboard/report-factory",
  },
];

export function getModuleById(id: number): PlatformModuleEntry | undefined {
  return PLATFORMS_MODULES.find((mod) => mod.id === id);
}

export function getModuleBySlug(slug: string): PlatformModuleEntry | undefined {
  return PLATFORMS_MODULES.find((mod) => mod.slug === slug);
}
