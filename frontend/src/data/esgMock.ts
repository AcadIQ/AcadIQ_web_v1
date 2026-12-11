import type {
  KpiMetric,
  ObservationSeverity,
  ReadinessStatus,
} from "@/types/institutional";

export interface EsgPillarItem {
  id: string;
  code: string;
  name: string;
  scorePct: number;
  status: ReadinessStatus;
  owningUnit: string;
  keyDetail: string;
}

export interface SustainabilityNoteItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export interface SdgCoverageRow {
  id: string;
  sdg: string;
  focusArea: string;
  status: ReadinessStatus;
  statusLabel: string;
}

export const ESG_KPIS: KpiMetric[] = [
  {
    id: "esg-composite",
    label: "ESG Composite",
    value: "68",
    unit: "%",
    subtext: "Watch",
    accent: "gold",
  },
  {
    id: "sdgs-mapped",
    label: "SDGs Mapped",
    value: "11",
    unit: "/ 17",
    subtext: "active indicator mapping",
    accent: "blue",
  },
  {
    id: "environmental-data",
    label: "Environmental Data",
    value: "54",
    unit: "%",
    subtext: "automated / IoT-sourced",
    accent: "blue",
  },
  {
    id: "social-score",
    label: "Social Score",
    value: "79",
    unit: "%",
    trend: "3 pts",
    deltaTone: "positive",
    accent: "primary",
  },
];

export const ESG_PILLARS: EsgPillarItem[] = [
  {
    id: "environmental",
    code: "E",
    name: "Environmental",
    scorePct: 54,
    status: "at_risk",
    owningUnit: "Campus Operations & Sustainability Cell",
    keyDetail: "Energy, water & waste logs partially manual",
  },
  {
    id: "social",
    code: "S",
    name: "Social",
    scorePct: 79,
    status: "watch",
    owningUnit: "HRMS, Admissions & Outreach",
    keyDetail: "Reuses verified NAAC/NIRF faculty & student data",
  },
  {
    id: "governance",
    code: "G",
    name: "Governance",
    scorePct: 74,
    status: "watch",
    owningUnit: "Registrar & Statutory Compliance",
    keyDetail: "DPDP Act 2023 & ethics audit logs active",
  },
];

export const SUSTAINABILITY_NOTES: SustainabilityNoteItem[] = [
  {
    id: "env-manual-logging",
    severity: "critical",
    message:
      "Environmental indicators (energy, water, waste) still largely manually logged, not IoT-integrated.",
  },
  {
    id: "social-naac-nirf-reuse",
    severity: "positive",
    message:
      "Social indicators reuse verified faculty and student data already collected for NAAC/NIRF.",
  },
  {
    id: "unmapped-sdgs",
    severity: "warning",
    message: "6 SDGs remain unmapped to any current institutional activity.",
  },
];

export const SDG_COVERAGE_ROWS: SdgCoverageRow[] = [
  {
    id: "sdg-4",
    sdg: "SDG 4",
    focusArea: "Quality Education",
    status: "on_track",
    statusLabel: "STRONG",
  },
  {
    id: "sdg-5",
    sdg: "SDG 5",
    focusArea: "Gender Equality",
    status: "watch",
    statusLabel: "PARTIAL",
  },
  {
    id: "sdg-13",
    sdg: "SDG 13",
    focusArea: "Climate Action",
    status: "at_risk",
    statusLabel: "LIMITED",
  },
];
