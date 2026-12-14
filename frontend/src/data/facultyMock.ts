import type {
  KpiMetric,
  ObservationSeverity,
} from "@/types/institutional";

export type QualificationBandStatus = "growing" | "stable" | "declining";

export interface FacultyQualificationBand {
  id: string;
  code: string;
  label: string;
  sharePct: number;
  count: number;
  status: QualificationBandStatus;
  owningUnit: string;
  detail: string;
}

export interface FacultySignalItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export interface FacultyProductivitySegment {
  id: string;
  label: string;
  percentage: number;
  color: string;
}

export const FACULTY_KPIS: KpiMetric[] = [
  {
    id: "total-faculty",
    label: "Total Faculty",
    value: "612",
    subtext: "across all departments",
    accent: "primary",
  },
  {
    id: "phd-qualified",
    label: "PhD Qualified",
    value: "312",
    subtext: "51% of total faculty — feeds NAAC, NIRF, ESG",
    accent: "blue",
  },
  {
    id: "avg-workload",
    label: "Avg. Workload",
    value: "16.4",
    unit: "hrs/wk",
    subtext: "within institutional norm",
    accent: "blue",
  },
  {
    id: "pd-participation",
    label: "PD Participation",
    value: "79",
    unit: "%",
    subtext: "professional development this year",
    accent: "blue",
  },
];

export const FACULTY_QUALIFICATION_BANDS: FacultyQualificationBand[] = [
  {
    id: "phd",
    code: "PhD",
    label: "PhD Holders",
    sharePct: 51,
    count: 312,
    status: "growing",
    owningUnit: "HRMS & Academic Affairs",
    detail: "Shared live across NAAC Criterion 2, NIRF TLR, and ESG social indicators",
  },
  {
    id: "net-set",
    code: "NET",
    label: "NET / SET Qualified",
    sharePct: 34,
    count: 208,
    status: "stable",
    owningUnit: "Department Chairs",
    detail: "Meets UGC statutory teaching eligibility norms",
  },
  {
    id: "pg-only",
    code: "PG",
    label: "Postgraduate Only",
    sharePct: 15,
    count: 92,
    status: "declining",
    owningUnit: "Faculty Development Cell",
    detail: "Enrolled in doctoral upskilling & research mentorship tracks",
  },
];

export const FACULTY_SIGNALS: FacultySignalItem[] = [
  {
    id: "phd-shared-reuse",
    severity: "positive",
    message:
      "PhD-qualified faculty count is reused automatically across NAAC Criterion 2, NIRF TLR and ESG social indicators.",
  },
  {
    id: "math-workload-norm",
    severity: "warning",
    message:
      "Average teaching load in the Mathematics department runs above the institutional norm.",
  },
  {
    id: "pd-activity-gap",
    severity: "critical",
    message:
      "21% of faculty have not logged professional development activity this cycle.",
  },
];

export const FACULTY_PRODUCTIVITY_MIX: FacultyProductivitySegment[] = [
  {
    id: "active",
    label: "Actively publishing",
    percentage: 68,
    color: "#011F7B",
  },
  {
    id: "occasional",
    label: "Occasional",
    percentage: 22,
    color: "#FFBA09",
  },
  {
    id: "none",
    label: "None logged",
    percentage: 10,
    color: "#64748B",
  },
];
