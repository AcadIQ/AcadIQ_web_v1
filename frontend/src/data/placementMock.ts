import type { KpiMetric, ObservationSeverity } from "@/types/institutional";

export interface PlacementFunnelStageItem {
  id: string;
  stage: string;
  count: number;
  displayCount: string;
  pctOfEligible: number;
  owningUnit: string;
  detail: string;
}

export interface EmployabilitySignalItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export const PLACEMENT_KPIS: KpiMetric[] = [
  {
    id: "placement-rate",
    label: "Placement Rate",
    value: "87",
    unit: "%",
    trend: "3 pts vs last year",
    deltaTone: "positive",
    accent: "primary",
  },
  {
    id: "avg-package",
    label: "Avg. Package",
    value: "6.4",
    unit: "LPA",
    subtext: "across eligible graduates",
    accent: "blue",
  },
  {
    id: "recruiters-visited",
    label: "Recruiters Visited",
    value: "96",
    subtext: "this placement season",
    accent: "blue",
  },
  {
    id: "skill-gap-flags",
    label: "Skill-Gap Flags",
    value: "12",
    subtext: "linked to Curriculum module",
    accent: "gold",
  },
];

export const PLACEMENT_FUNNEL_STAGES: PlacementFunnelStageItem[] = [
  {
    id: "eligible",
    stage: "Eligible Batch",
    count: 1180,
    displayCount: "1,180",
    pctOfEligible: 100,
    owningUnit: "Controller of Examinations & Deans",
    detail: "Final-year graduating students meeting placement eligibility",
  },
  {
    id: "registered",
    stage: "Registered",
    count: 1094,
    displayCount: "1,094",
    pctOfEligible: 93,
    owningUnit: "Placement & Career Services",
    detail: "Opted into campus placement drives (86 opted for higher studies)",
  },
  {
    id: "interviewed",
    stage: "Interviewed",
    count: 1050,
    displayCount: "1,050",
    pctOfEligible: 89,
    owningUnit: "Placement & Career Services",
    detail: "Attended at least one technical or HR interview round",
  },
  {
    id: "offers-made",
    stage: "Offers Made",
    count: 1071,
    displayCount: "1,071",
    pctOfEligible: 91,
    owningUnit: "Recruiter Relations",
    detail: "Total verified offer letters issued including multiple offers",
  },
  {
    id: "offers-accepted",
    stage: "Offers Accepted",
    count: 1027,
    displayCount: "1,027",
    pctOfEligible: 87,
    owningUnit: "Placement & Career Services",
    detail: "Net unique students placed with signed offer acceptance",
  },
];

export const EMPLOYABILITY_SIGNALS: EmployabilitySignalItem[] = [
  {
    id: "cs-led-improvement",
    severity: "positive",
    message:
      "Placement rate improved for the second straight year, led by the Computer Science cohort.",
  },
  {
    id: "offer-acceptance-gap",
    severity: "warning",
    message:
      "Offer-acceptance gap of 44 students, mostly multiple-offer overlaps.",
  },
  {
    id: "fintech-cloud-skill-gaps",
    severity: "critical",
    message:
      "Skill-gap flags in FinTech and Cloud/DevOps correlate with lower recruiter conversion in those tracks.",
  },
];
