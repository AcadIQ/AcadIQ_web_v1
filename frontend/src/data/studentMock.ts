import type {
  KpiAccent,
  KpiMetric,
  ObservationSeverity,
} from "@/types/institutional";

export interface StudentFunnelStage {
  id: string;
  stage: string;
  count: number;
  displayCount: string;
  pctOfIntake: number;
  tone: KpiAccent;
  owningUnit: string;
  detail: string;
}

export interface LifecycleAlert {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export const STUDENT_KPIS: KpiMetric[] = [
  {
    id: "total-students",
    label: "Total Students",
    value: "4,930",
    subtext: "across all programmes",
    accent: "primary",
  },
  {
    id: "at-risk-flags",
    label: "At-Risk Flags",
    value: "146",
    subtext: "dropout/performance risk",
    accent: "gold",
  },
  {
    id: "retention-rate",
    label: "Retention Rate",
    value: "93.2",
    unit: "%",
    trend: "0.8 pt",
    deltaTone: "positive",
    accent: "blue",
  },
  {
    id: "placement-rate",
    label: "Placement Rate",
    value: "87",
    unit: "%",
    subtext: "of eligible graduating batch",
    accent: "blue",
  },
];

export const STUDENT_FUNNEL_STAGES: StudentFunnelStage[] = [
  {
    id: "admitted",
    stage: "Admitted",
    count: 5120,
    displayCount: "5,120",
    pctOfIntake: 100,
    tone: "primary",
    owningUnit: "Office of Admissions",
    detail: "Sanctioned intake & confirmed offers across UG/PG/PhD",
  },
  {
    id: "enrolled",
    stage: "Enrolled & Active",
    count: 4930,
    displayCount: "4,930",
    pctOfIntake: 96,
    tone: "primary",
    owningUnit: "Registrar & SIS",
    detail: "Active student roll synced from SIS / ERP",
  },
  {
    id: "at-risk",
    stage: "Flagged At-Risk",
    count: 146,
    displayCount: "146",
    pctOfIntake: 24,
    tone: "gold",
    owningUnit: "Mentoring & Academic Deans",
    detail: "Combined attendance (<75%) & CGPA intervention cohort",
  },
  {
    id: "graduating",
    stage: "Graduating Batch",
    count: 1180,
    displayCount: "1,180",
    pctOfIntake: 42,
    tone: "blue",
    owningUnit: "Controller of Examinations",
    detail: "Final-year eligible cohort for degree completion",
  },
  {
    id: "placed",
    stage: "Placed",
    count: 1027,
    displayCount: "1,027",
    pctOfIntake: 37,
    tone: "blue",
    owningUnit: "Placement & Career Services",
    detail: "Verified campus offers & higher-studies progression",
  },
];

export const LIFECYCLE_ALERTS: LifecycleAlert[] = [
  {
    id: "at-risk-threshold-breach",
    severity: "critical",
    message:
      "146 students flagged for combined attendance and CGPA risk — 34 above the department's usual threshold.",
  },
  {
    id: "admitted-enrolled-gap",
    severity: "warning",
    message:
      "190-student gap between admitted and currently active enrolment; largely accounted for by transfers.",
  },
  {
    id: "placement-rate-yoy",
    severity: "positive",
    message:
      "Placement rate up year-on-year, tracked live from the Placement & Employability module.",
  },
];
