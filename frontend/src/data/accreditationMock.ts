import type {
  KpiMetric,
  ObservationSeverity,
  ReadinessStatus,
} from "@/types/institutional";

export interface NaacCriterionItem {
  id: string;
  code: string;
  name: string;
  scorePct: number;
  status: ReadinessStatus;
  owningUnit: string;
  metricsCount: number;
  pendingDocs: number;
}

export interface AccreditationGapAlert {
  id: string;
  severity: ObservationSeverity;
  message: string;
  tag: string;
}

export interface UpcomingSubmissionItem {
  id: string;
  framework: string;
  status: ReadinessStatus;
  statusLabel: string;
  due: string;
}

export const ACCREDITATION_KPIS: KpiMetric[] = [
  {
    id: "frameworks-managed",
    label: "Frameworks Managed",
    value: "6",
    subtext: "NAAC · NBA · IQAC · SSR · AQAR · IIQA",
    accent: "blue",
  },
  {
    id: "criteria-on-track",
    label: "Criteria On Track",
    value: "5",
    unit: "/ 7",
    subtext: "NAAC criteria",
    accent: "primary",
  },
  {
    id: "evidence-pending",
    label: "Evidence Pending",
    value: "23",
    subtext: "Criterion 3 & 5",
    accent: "gold",
  },
  {
    id: "next-submission",
    label: "Next Submission",
    value: "AQAR",
    subtext: "due in 41 days",
    accent: "blue",
  },
];

export const NAAC_CRITERIA_ITEMS: NaacCriterionItem[] = [
  {
    id: "criterion-1",
    code: "C1",
    name: "Curricular Aspects",
    scorePct: 90,
    status: "on_track",
    owningUnit: "Academic Council & BoS",
    metricsCount: 8,
    pendingDocs: 0,
  },
  {
    id: "criterion-2",
    code: "C2",
    name: "Teaching-Learning",
    scorePct: 86,
    status: "on_track",
    owningUnit: "IQAC & Deans",
    metricsCount: 11,
    pendingDocs: 2,
  },
  {
    id: "criterion-3",
    code: "C3",
    name: "Research & Extension",
    scorePct: 58,
    status: "at_risk",
    owningUnit: "Office of Research",
    metricsCount: 10,
    pendingDocs: 14,
  },
  {
    id: "criterion-4",
    code: "C4",
    name: "Infrastructure",
    scorePct: 81,
    status: "on_track",
    owningUnit: "Campus Operations & IT",
    metricsCount: 6,
    pendingDocs: 0,
  },
  {
    id: "criterion-5",
    code: "C5",
    name: "Student Support",
    scorePct: 77,
    status: "watch",
    owningUnit: "Student Affairs & Placement",
    metricsCount: 7,
    pendingDocs: 5,
  },
  {
    id: "criterion-6",
    code: "C6",
    name: "Governance",
    scorePct: 74,
    status: "watch",
    owningUnit: "Registrar & IQAC",
    metricsCount: 6,
    pendingDocs: 2,
  },
  {
    id: "criterion-7",
    code: "C7",
    name: "Institutional Values",
    scorePct: 88,
    status: "on_track",
    owningUnit: "Sustainability & Ethics Cell",
    metricsCount: 4,
    pendingDocs: 0,
  },
];

export const ACCREDITATION_GAP_ALERTS: AccreditationGapAlert[] = [
  {
    id: "gap-criterion-3-evidence",
    severity: "critical",
    message:
      "Criterion 3 (Research & Extension) short of 23 supporting evidence documents ahead of SSR.",
    tag: "Criterion 3",
  },
  {
    id: "gap-iqac-q1-minutes",
    severity: "warning",
    message: "IQAC minutes for Q1 not yet indexed to the evidence repository.",
    tag: "IQAC",
  },
  {
    id: "gap-criterion-1-approved",
    severity: "positive",
    message:
      "Criterion 1 fully evidence-mapped and reviewer-approved for the current cycle.",
    tag: "Criterion 1",
  },
];

export const UPCOMING_SUBMISSIONS: UpcomingSubmissionItem[] = [
  {
    id: "aqar",
    framework: "AQAR 2025-26",
    status: "watch",
    statusLabel: "DRAFT",
    due: "41 days",
  },
  {
    id: "ssr",
    framework: "NAAC SSR",
    status: "at_risk",
    statusLabel: "GAPS OPEN",
    due: "5 months",
  },
  {
    id: "nba",
    framework: "NBA (CS Dept)",
    status: "on_track",
    statusLabel: "ON TRACK",
    due: "7 months",
  },
];
