import type { KpiMetric, ObservationSeverity } from "@/types/institutional";

export type SemesterTrendStatus = "stable" | "improving";

export interface SemesterResultTrendItem {
  id: string;
  code: string;
  semester: string;
  passRatePct: number;
  status: SemesterTrendStatus;
  cohortSize: number;
  owningUnit: string;
  detail: string;
}

export interface QualitySignalItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export const EXAMINATION_KPIS: KpiMetric[] = [
  {
    id: "avg-pass-rate",
    label: "Avg. Pass Rate",
    value: "91.4",
    unit: "%",
    trend: "1.1 pt",
    deltaTone: "positive",
    accent: "primary",
  },
  {
    id: "co-po-attainment",
    label: "CO/PO Attainment",
    value: "84",
    unit: "%",
    subtext: "institutional average",
    accent: "blue",
  },
  {
    id: "anomaly-flags",
    label: "Anomaly Flags",
    value: "7",
    subtext: "unusual score patterns",
    accent: "gold",
  },
  {
    id: "result-backlog",
    label: "Result Backlog",
    value: "0",
    subtext: "all results published on schedule",
    accent: "blue",
  },
];

export const SEMESTER_RESULT_TRENDS: SemesterResultTrendItem[] = [
  {
    id: "sem1-last",
    code: "S1·25",
    semester: "Sem 1 (last yr)",
    passRatePct: 88,
    status: "stable",
    cohortSize: 4810,
    owningUnit: "Controller of Examinations",
    detail: "Baseline pass-rate cycle across all UG & PG programmes",
  },
  {
    id: "sem2-last",
    code: "S2·25",
    semester: "Sem 2 (last yr)",
    passRatePct: 90,
    status: "stable",
    cohortSize: 4845,
    owningUnit: "Controller of Examinations",
    detail: "2.0-pt gain led by Engineering & Computing cohorts",
  },
  {
    id: "sem1-this",
    code: "S1·26",
    semester: "Sem 1 (this yr)",
    passRatePct: 92,
    status: "improving",
    cohortSize: 4910,
    owningUnit: "Controller of Examinations",
    detail: "Highest semester pass rate in the 4-cycle window",
  },
  {
    id: "sem2-this",
    code: "S2·26",
    semester: "Sem 2 (this yr)",
    passRatePct: 91,
    status: "stable",
    cohortSize: 4930,
    owningUnit: "Controller of Examinations",
    detail: "Results published on schedule; 7 evaluation-centre anomalies under review",
  },
];

export const QUALITY_SIGNALS: QualitySignalItem[] = [
  {
    id: "anomaly-clustering",
    severity: "warning",
    message:
      "7 anomaly flags raised for unusual score clustering in one evaluation centre — under review.",
  },
  {
    id: "co-po-benchmark",
    severity: "positive",
    message:
      "CO/PO attainment holding above the 80% institutional benchmark for the third consecutive cycle.",
  },
  {
    id: "no-result-backlog",
    severity: "positive",
    message: "No result-publication backlog this cycle — all departments on schedule.",
  },
];
