import type {
  KpiMetric,
  ObservationSeverity,
  ReadinessStatus,
} from "@/types/institutional";

export interface NirfPillarItem {
  id: string;
  code: string;
  name: string;
  weightPct: number;
  readinessPct: number;
  status: ReadinessStatus;
  owningUnit: string;
  keyMetric: string;
}

export interface RankingInsightItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export interface CompositeContributionSegment {
  id: string;
  label: string;
  percentage: number;
  color: string;
}

export const RANKING_KPIS: KpiMetric[] = [
  {
    id: "nirf-composite",
    label: "NIRF Composite Score",
    value: "82.4",
    trend: "1.6 vs 2025 cycle",
    deltaTone: "positive",
    accent: "primary",
  },
  {
    id: "pillars-on-track",
    label: "Pillars On Track",
    value: "2",
    unit: "/ 5",
    subtext: "TLR & Graduation Outcomes",
    accent: "blue",
  },
  {
    id: "peer-percentile",
    label: "Peer Percentile",
    value: "74",
    unit: "th",
    subtext: "within benchmark cohort",
    accent: "blue",
  },
  {
    id: "perception-score",
    label: "Perception Score",
    value: "74",
    unit: "%",
    subtext: "Lowest-weighted pillar",
    accent: "gold",
  },
];

export const NIRF_PILLARS: NirfPillarItem[] = [
  {
    id: "tlr",
    code: "TLR",
    name: "Teaching, Learning & Resources",
    weightPct: 30,
    readinessPct: 88,
    status: "on_track",
    owningUnit: "Academic Affairs & HRMS",
    keyMetric: "FSR 1:14.2 · PhD share 78%",
  },
  {
    id: "rp",
    code: "RP",
    name: "Research & Professional Practice",
    weightPct: 30,
    readinessPct: 76,
    status: "watch",
    owningUnit: "Office of Research",
    keyMetric: "Scopus/WoS & granted patents sync",
  },
  {
    id: "go",
    code: "GO",
    name: "Graduation Outcomes",
    weightPct: 20,
    readinessPct: 91,
    status: "on_track",
    owningUnit: "Examination & Placement Cell",
    keyMetric: "94.2% minimum-time graduation",
  },
  {
    id: "oi",
    code: "OI",
    name: "Outreach & Inclusivity",
    weightPct: 10,
    readinessPct: 79,
    status: "watch",
    owningUnit: "Admissions & Outreach",
    keyMetric: "Regional & gender diversity verified",
  },
  {
    id: "pr",
    code: "PR",
    name: "Perception",
    weightPct: 10,
    readinessPct: 74,
    status: "watch",
    owningUnit: "Institutional Ranking Cell",
    keyMetric: "Academic & employer survey responses",
  },
];

export const RANKING_INSIGHTS: RankingInsightItem[] = [
  {
    id: "insight-go-strongest",
    severity: "positive",
    message:
      "Graduation Outcomes remains the strongest pillar, driven by placement and progression data.",
  },
  {
    id: "insight-rp-refresh",
    severity: "warning",
    message:
      "Research & Professional Practice — the highest-weighted pillar alongside TLR — needs publication and patent data refreshed.",
  },
  {
    id: "insight-pr-surveys",
    severity: "critical",
    message:
      "Perception scoring depends on external survey response rates, currently below target.",
  },
];

export const COMPOSITE_CONTRIBUTION: CompositeContributionSegment[] = [
  {
    id: "tlr-go",
    label: "TLR + Grad. Outcomes",
    percentage: 50,
    color: "#011F7B",
  },
  {
    id: "rp-oi",
    label: "Research + Outreach",
    percentage: 40,
    color: "#FFBA09",
  },
  {
    id: "pr",
    label: "Perception",
    percentage: 10,
    color: "#64748B",
  },
];
