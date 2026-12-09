export interface FrameworkMappingRow {
  id: string;
  element: string;
  naac: string;
  nirf: string;
  esg: string;
  difference: string;
  category: "Academic" | "Research" | "Finance & Support" | "ESG & Inclusion";
}

export interface PlatformModule {
  id: number;
  name: string;
  category: "Core Intelligence" | "Domain Modules" | "Cross-Cutting";
  naacCriterion: string;
  nirfGroup: string;
  sustainability: string;
  description: string;
}

export interface ValidationLevel {
  level: number;
  name: string;
  costOrder: string;
  example: string;
  rule: string;
}

export interface DomainOwner {
  domain: string;
  owner: string;
  channel: string;
}

export const HERO_STATS = [
  {
    value: "15 / 57",
    label: "NAAC DVV items overlapping with NIRF",
    detail: "26% direct element overlap identified across frameworks",
  },
  {
    value: "5-Level",
    label: "Sequential validation pipeline",
    detail: "Format, plausibility, cross-system, historical & evidence checks",
  },
  {
    value: "58.3%",
    label: "Effort reduction at full 3-framework overlap",
    detail: "Analytical model at v = 0.25 validation overhead",
  },
  {
    value: "100%",
    label: "Human approval boundary",
    detail: "Only verified, lineage-backed elements enter AI drafts",
  },
];

export const ARCHITECTURE_LAYERS = [
  {
    layer: "Layer 1",
    title: "Institutional Sources & 7 Channels",
    subtitle: "ERP, SIS, HRMS, LMS, Finance, Research, Sensors & Documents",
    items: [
      "Direct DB & API connectors (Channels 1–2)",
      "Structured spreadsheets & CSVs (Channel 3)",
      "Unstructured PDFs & appointment letters (Channel 4)",
      "Owner forms, surveys & external bibliographic feeds (Channels 5–7)",
    ],
    accent: "border-slate-300 bg-white",
    badge: "bg-slate-100 text-slate-700",
  },
  {
    layer: "Layer 2",
    title: "Intake, OCR & 5-Level Validation",
    subtitle: "ETL Pipelines, Layout-Aware Extraction & Quality Gates",
    items: [
      "Layout-aware OCR & field extraction for scanned evidence",
      "Sequential 5-level validation (cheap structural checks first)",
      "Confidence scoring: Verified, Needs Review, or Unverified",
      "Automated extraction & audit access logs",
    ],
    accent: "border-blue-200 bg-blue-50/40",
    badge: "bg-blue-100 text-blue-800",
  },
  {
    layer: "Layer 3",
    title: "Institutional Data Platform",
    subtitle: "Atomic Data Elements, Evidence Links & Versioned Rules",
    items: [
      "Single source of truth for atomic institutional facts",
      "Explicit definitions: unit, period, population, inclusions/exclusions",
      "Versioned derivation rules stored per framework & cycle",
      "Complete lineage from raw source to element",
    ],
    accent: "border-indigo-200 bg-indigo-50/40",
    badge: "bg-indigo-100 text-indigo-800",
  },
  {
    layer: "Layer 4",
    title: "Reporting Factory & Human Approval",
    subtitle: "Multi-Framework Indicators, Gap Scoring & Cited Drafts",
    items: [
      "Computes NAAC, NIRF, AQAR & ESG metrics from shared elements",
      "Cycle-over-cycle diffing when framework formulas change",
      "Citation-enforced AI narrative drafting for self-study reports",
      "Side-by-side source viewer for accountable owner sign-off",
    ],
    accent: "border-emerald-200 bg-emerald-50/40",
    badge: "bg-emerald-100 text-emerald-800",
  },
];

export const VALIDATION_LEVELS: ValidationLevel[] = [
  {
    level: 1,
    name: "Format",
    costOrder: "Instant schema gate",
    example: "A non-numeric value entered in a student count field",
    rule: "Enforces data types, units, date windows, and required metadata before ingestion.",
  },
  {
    level: 2,
    name: "Plausibility",
    costOrder: "Domain bounds check",
    example: "Faculty profile lists teaching experience of 120 years",
    rule: "Flags impossible ranges, negative expenditures, or ratio anomalies.",
  },
  {
    level: 3,
    name: "Cross-System Agreement",
    costOrder: "Multi-source reconciliation",
    example: "ERP shows 4,820 students while a department file shows 4,930",
    rule: "Reconciles HRMS, SIS/ERP, finance, and departmental spreadsheets.",
  },
  {
    level: 4,
    name: "Historical Consistency",
    costOrder: "Year-over-year delta",
    example: "Enrolment jumps from 4,650 to 7,900 in a single academic year",
    rule: "Compares current elements against prior reporting cycles to catch drift.",
  },
  {
    level: 5,
    name: "Evidence Sufficiency",
    costOrder: "Document verification",
    example: "Reported placement rate does not match attached placement records",
    rule: "Verifies that supporting appointment letters, ledgers, or PDFs substantiate the element.",
  },
];

export const EVIDENCE_LIFECYCLE = [
  { step: "01", title: "Metric", detail: "Framework requirement mapped to atomic element definition" },
  { step: "02", title: "Data", detail: "Fact ingested via ERP/API, file, form, or survey channel" },
  { step: "03", title: "Evidence Document", detail: "Supporting proof attached with immutable lineage" },
  { step: "04", title: "AI Verification", detail: "OCR extraction + 5-level checks flag anomalies" },
  { step: "05", title: "Reviewer Approval", detail: "Accountable owner verifies side-by-side with source" },
  { step: "06", title: "Framework Mapping", detail: "Versioned rules derive NAAC, NIRF & ESG outputs" },
];

export const INDICATOR_MAPPINGS: FrameworkMappingRow[] = [
  {
    id: "enrolment",
    element: "Enrolment and intake",
    naac: "Extended profile 1.1; 2.1.1 (seats filled vs. sanctioned)",
    nirf: "SS (sanctioned intake, enrolled & doctoral students)",
    esg: "Mapped at category level (THE / STARS)",
    difference:
      "NAAC extended-profile count excludes doctoral students; NIRF counts them separately.",
    category: "Academic",
  },
  {
    id: "fsr",
    element: "Faculty-student ratio",
    naac: "2.2.2 (students per full-time teacher)",
    nirf: "FSR (Teaching, Learning & Resources)",
    esg: "Mapped at category level",
    difference:
      "NAAC asks for the ratio for the preceding year; NIRF builds it from sanctioned intake and doctoral enrolment.",
    category: "Academic",
  },
  {
    id: "fqe",
    element: "Faculty qualification & experience",
    naac: "2.4.2 (PhD teachers); 2.4.3 (average experience)",
    nirf: "FQE (doctoral share, experience bands)",
    esg: "Mapped at category level",
    difference:
      "NAAC wants a five-year series and an average; NIRF uses the previous year and structured experience bands.",
    category: "Academic",
  },
  {
    id: "expenditure",
    element: "Institutional expenditure",
    naac: "Extended profile 3.1; 4.1.2",
    nirf: "FRU (capital & operational spending per student)",
    esg: "Mapped at category level",
    difference:
      "Expense categories and per-student scaling denominators differ across both submissions.",
    category: "Finance & Support",
  },
  {
    id: "publications",
    element: "Publications and patents",
    naac: "3.4.4 (papers in UGC CARE); 3.4.2 (patents awarded)",
    nirf: "PU, IPR (bibliographic & patent metrics)",
    esg: "Mapped at category level",
    difference:
      "NAAC uses institution-reported data; NIRF uses selected bibliographic databases and counts published + granted patents.",
    category: "Research",
  },
  {
    id: "funding",
    element: "Research funding & consultancy",
    naac: "3.2.1; 3.5.1",
    nirf: "FPPP (footprint of projects & professional practice)",
    esg: "Mapped at category level",
    difference: "NAAC asks for a five-year window; NIRF uses a shorter three-year window.",
    category: "Research",
  },
  {
    id: "phd",
    element: "Doctoral graduates",
    naac: "3.4.3 (per recognised guide)",
    nirf: "GPHD (PhD students graduated)",
    esg: "Mapped at category level",
    difference: "NAAC scales by number of recognised guides; NIRF counts total graduates.",
    category: "Research",
  },
  {
    id: "exams",
    element: "Examination results",
    naac: "2.6.2 (pass percentage)",
    nirf: "GUE (university examinations)",
    esg: "Mapped at category level",
    difference: "Reference year and student cohort denominator differ between NAAC and NIRF.",
    category: "Academic",
  },
  {
    id: "scholarships",
    element: "Scholarships & financial aid",
    naac: "5.1.1 (scholarships or freeships)",
    nirf: "ESCS (full tuition reimbursement)",
    esg: "Mapped at category level",
    difference:
      "NAAC counts any scholarship or freeship; NIRF counts economically/socially challenged students receiving full tuition reimbursement.",
    category: "Finance & Support",
  },
  {
    id: "energy",
    element: "Renewable energy",
    naac: "7.1.2 (alternate energy facilities)",
    nirf: "MIRS (sustainable living practices, partial)",
    esg: "QS: renewables generated on site • GreenMetric: energy & climate change",
    difference: "NAAC asks about facilities installed; QS asks for actual energy generated on site.",
    category: "ESG & Inclusion",
  },
  {
    id: "women",
    element: "Women faculty & leaders",
    naac: "Not in DVV list",
    nirf: "WD (women students, faculty & senior posts)",
    esg: "QS: women in leadership ratio",
    difference: "NIRF counts women across students, faculty, and senior posts; QS measures leadership roles.",
    category: "ESG & Inclusion",
  },
  {
    id: "outreach",
    element: "Outreach & community work",
    naac: "3.6.2 (extension & outreach programmes)",
    nirf: "Not mapped separately",
    esg: "QS: outreach & community engagement",
    difference: "Shared institutional evidence repository links community initiatives across NAAC & QS.",
    category: "ESG & Inclusion",
  },
];

export const PLATFORM_MODULES: PlatformModule[] = [
  {
    id: 1,
    name: "Institutional Overview",
    category: "Cross-Cutting",
    naacCriterion: "All (1–7)",
    nirfGroup: "All",
    sustainability: "STARS, THE, QS, GreenMetric",
    description: "Executive single-pane readiness status across accreditation, ranking, and ESG cycles.",
  },
  {
    id: 2,
    name: "Accreditation & Quality",
    category: "Core Intelligence",
    naacCriterion: "Criteria 1 to 7",
    nirfGroup: "—",
    sustainability: "—",
    description: "Tracks all 52 NAAC DVV metrics, 5 extended-profile items, and annual AQAR preparation.",
  },
  {
    id: 3,
    name: "Ranking Intelligence",
    category: "Core Intelligence",
    naacCriterion: "—",
    nirfGroup: "TLR, RP, GO, OI, PR",
    sustainability: "—",
    description: "Monitors NIRF weighted groups (0.30 / 0.30 / 0.20 / 0.10 / 0.10) and sensitivity levers.",
  },
  {
    id: 4,
    name: "ESG & Sustainability",
    category: "Core Intelligence",
    naacCriterion: "Criterion 7",
    nirfGroup: "TLR, OI",
    sustainability: "STARS, THE, QS, GreenMetric",
    description: "Unifies SDG 17 + top SDGs, QS Environmental/Social/Governance, and campus green metrics.",
  },
  {
    id: 5,
    name: "Research & Innovation",
    category: "Domain Modules",
    naacCriterion: "Criterion 3",
    nirfGroup: "RP",
    sustainability: "—",
    description: "Reconciles UGC CARE vs. Scopus/WoS publications, patents, grants, and PhD completions.",
  },
  {
    id: 6,
    name: "Student Intelligence",
    category: "Domain Modules",
    naacCriterion: "Criteria 2, 5",
    nirfGroup: "TLR, OI",
    sustainability: "—",
    description: "Manages sanctioned intake, enrolment, diversity aggregates, and scholarship cohorts.",
  },
  {
    id: 7,
    name: "Faculty Intelligence",
    category: "Domain Modules",
    naacCriterion: "Criterion 2",
    nirfGroup: "TLR",
    sustainability: "QS",
    description: "Tracks employment status, workload share, doctoral qualifications, and leadership ratios.",
  },
  {
    id: 8,
    name: "Curriculum Intelligence",
    category: "Domain Modules",
    naacCriterion: "Criteria 1, 2",
    nirfGroup: "—",
    sustainability: "—",
    description: "Maps programme revisions, academic flexibility, and outcome-based education alignment.",
  },
  {
    id: 9,
    name: "Examination & Quality",
    category: "Domain Modules",
    naacCriterion: "Criterion 2",
    nirfGroup: "GO",
    sustainability: "—",
    description: "Computes pass percentages and graduation outcomes using framework-specific denominators.",
  },
  {
    id: 10,
    name: "Placement & Employability",
    category: "Domain Modules",
    naacCriterion: "Criterion 5",
    nirfGroup: "—",
    sustainability: "—",
    description: "Verifies placement offers, higher studies progression, and median salary records.",
  },
  {
    id: 11,
    name: "Outreach & Impact",
    category: "Domain Modules",
    naacCriterion: "Criterion 3",
    nirfGroup: "OI",
    sustainability: "QS",
    description: "Catalogues extension activities, NSS/community initiatives, and regional inclusivity.",
  },
  {
    id: 12,
    name: "Governance & Compliance",
    category: "Domain Modules",
    naacCriterion: "Criterion 6",
    nirfGroup: "—",
    sustainability: "QS, STARS",
    description: "Enforces DPDP Act 2023 minimisation, role-based access, and institutional ethics logs.",
  },
  {
    id: 13,
    name: "Evidence Repository",
    category: "Cross-Cutting",
    naacCriterion: "All",
    nirfGroup: "All",
    sustainability: "All",
    description: "Centralized immutable store linking every data element to geo-tagged photos, PDFs & ledgers.",
  },
  {
    id: 14,
    name: "AI Intelligence Layer",
    category: "Cross-Cutting",
    naacCriterion: "All",
    nirfGroup: "All",
    sustainability: "All",
    description: "LayoutLM-style document extraction, Level 1–5 anomaly detection, and gap diagnostics.",
  },
  {
    id: 15,
    name: "Report Factory",
    category: "Cross-Cutting",
    naacCriterion: "All",
    nirfGroup: "All",
    sustainability: "All",
    description: "Generates citation-backed SSR, AQAR, NIRF, and ESG narratives gated by human sign-off.",
  },
];

export const DOMAIN_OWNERS: DomainOwner[] = [
  { domain: "Student Records", owner: "Registrar Office", channel: "SIS / ERP" },
  { domain: "Faculty Records", owner: "Human Resources", channel: "HRMS + Appointment PDFs" },
  { domain: "Research & Patents", owner: "Research Cell", channel: "Bibliographic APIs + Grants" },
  { domain: "Institutional Finance", owner: "Finance Office", channel: "Audited Ledgers" },
  { domain: "Sustainability & Energy", owner: "Sustainability Cell", channel: "Campus Sensors + Utility Bills" },
  { domain: "Placements & Progression", owner: "Placement Cell", channel: "Placement Portal + Offer Letters" },
  { domain: "NAAC / AQAR Submissions", owner: "IQAC Coordinator", channel: "Approval & Lineage Gate" },
  { domain: "NIRF Submissions", owner: "Ranking Cell", channel: "Rule Engine & Aggregates" },
];
