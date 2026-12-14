import type {
  DeltaTone,
  KpiMetric,
  ObservationSeverity,
} from "@/types/institutional";

export interface ResearchOutputCategoryItem {
  id: string;
  category: string;
  count: string;
  trend: string;
  trendTone: DeltaTone;
  frameworkMapping: string;
  owningUnit: string;
}

export interface ResearchSignalItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export interface OutputMixSegment {
  id: string;
  label: string;
  percentage: number;
  color: string;
}

export const RESEARCH_KPIS: KpiMetric[] = [
  {
    id: "publications",
    label: "Publications",
    value: "412",
    trend: "38 this year",
    deltaTone: "positive",
    accent: "primary",
  },
  {
    id: "patents-filed",
    label: "Patents Filed",
    value: "19",
    subtext: "6 granted, 13 pending",
    accent: "blue",
  },
  {
    id: "funded-projects",
    label: "Funded Projects",
    value: "27",
    subtext: "₹ value tracked in Finance module",
    accent: "blue",
  },
  {
    id: "phd-output",
    label: "PhD Output",
    value: "31",
    subtext: "scholars awarded this cycle",
    accent: "blue",
  },
];

export const RESEARCH_OUTPUT_CATEGORIES: ResearchOutputCategoryItem[] = [
  {
    id: "journals",
    category: "Journal Publications",
    count: "412",
    trend: "10%",
    trendTone: "positive",
    frameworkMapping: "NAAC 3.4.4 · NIRF PU",
    owningUnit: "Office of Research",
  },
  {
    id: "citations",
    category: "Citations",
    count: "3,180",
    trend: "14%",
    trendTone: "positive",
    frameworkMapping: "NIRF PU · Scopus/WoS",
    owningUnit: "Bibliometric Cell",
  },
  {
    id: "patents",
    category: "Patents Filed",
    count: "19",
    trend: "4",
    trendTone: "positive",
    frameworkMapping: "NAAC 3.4.2 · NIRF IPR",
    owningUnit: "IPR & Tech Transfer",
  },
  {
    id: "consultancy",
    category: "Consultancy Projects",
    count: "12",
    trend: "flat",
    trendTone: "neutral",
    frameworkMapping: "NAAC 3.5.1 · NIRF FPPP",
    owningUnit: "Industry Relations",
  },
  {
    id: "startups",
    category: "Start-ups Incubated",
    count: "5",
    trend: "2",
    trendTone: "positive",
    frameworkMapping: "NAAC Criterion 3 · IIC",
    owningUnit: "Innovation & Incubation Centre",
  },
];

export const RESEARCH_SIGNALS: ResearchSignalItem[] = [
  {
    id: "citation-quality-growth",
    severity: "positive",
    message:
      "Citation growth outpaces publication growth — indicates rising quality, not just volume.",
  },
  {
    id: "consultancy-plateau",
    severity: "warning",
    message:
      "Consultancy project revenue has plateaued for two consecutive quarters.",
  },
  {
    id: "patents-pending-sla",
    severity: "critical",
    message: "13 patents pending filing beyond the internal 90-day target.",
  },
];

export const OUTPUT_MIX_SEGMENTS: OutputMixSegment[] = [
  {
    id: "journal",
    label: "Journal",
    percentage: 65,
    color: "#011F7B",
  },
  {
    id: "conference",
    label: "Conference",
    percentage: 25,
    color: "#FFBA09",
  },
  {
    id: "book-chapters",
    label: "Book chapters",
    percentage: 10,
    color: "#64748B",
  },
];
