import type {
  KpiMetric,
  ObservationSeverity,
  ReadinessStatus,
} from "@/types/institutional";

export interface CurriculumDepartmentItem {
  id: string;
  code: string;
  department: string;
  completenessPct: number;
  status: ReadinessStatus;
  coursesCount: number;
  owningUnit: string;
  detail: string;
}

export interface CurriculumSignalItem {
  id: string;
  severity: ObservationSeverity;
  message: string;
}

export interface IndustryWatchlistItem {
  id: string;
  programme: string;
  gapArea: string;
  status: ReadinessStatus;
  priorityLabel: "HIGH" | "MEDIUM" | "LOW";
}

export const CURRICULUM_KPIS: KpiMetric[] = [
  {
    id: "courses-mapped",
    label: "Courses Mapped",
    value: "384",
    subtext: "course-outcome-assessment mapping complete",
    accent: "primary",
  },
  {
    id: "industry-aligned",
    label: "Industry-Aligned",
    value: "71",
    unit: "%",
    subtext: "of active courses",
    accent: "blue",
  },
  {
    id: "skill-gaps",
    label: "Skill Gaps Flagged",
    value: "12",
    subtext: "across 5 programmes",
    accent: "gold",
  },
  {
    id: "co-po-mapping",
    label: "CO-PO Mapping",
    value: "94",
    unit: "%",
    subtext: "complete across departments",
    accent: "blue",
  },
];

export const CURRICULUM_DEPARTMENTS: CurriculumDepartmentItem[] = [
  {
    id: "cs",
    code: "CS",
    department: "Computer Science",
    completenessPct: 97,
    status: "on_track",
    coursesCount: 112,
    owningUnit: "School of Computing",
    detail: "Full CO-PO-PSO matrix verified by Board of Studies",
  },
  {
    id: "math",
    code: "MA",
    department: "Mathematics",
    completenessPct: 91,
    status: "on_track",
    coursesCount: 84,
    owningUnit: "Dept. of Mathematics",
    detail: "OBE rubrics & assessment mapping synced",
  },
  {
    id: "commerce",
    code: "CM",
    department: "Commerce",
    completenessPct: 83,
    status: "watch",
    coursesCount: 108,
    owningUnit: "School of Commerce",
    detail: "FinTech elective outcomes awaiting BoS sign-off",
  },
  {
    id: "life-sciences",
    code: "LS",
    department: "Life Sciences",
    completenessPct: 76,
    status: "watch",
    coursesCount: 80,
    owningUnit: "Dept. of Life Sciences",
    detail: "Lab outcome alignment 14 pts below institutional target",
  },
];

export const CURRICULUM_SIGNALS: CurriculumSignalItem[] = [
  {
    id: "cs-math-lead",
    severity: "positive",
    message:
      "Computer Science & Mathematics departments lead on CO/PO mapping completeness.",
  },
  {
    id: "industry-relevance-gaps",
    severity: "warning",
    message:
      "12 courses flagged for industry-relevance gaps against current placement-sector demand.",
  },
  {
    id: "life-sciences-lag",
    severity: "critical",
    message: "Life Sciences mapping lags the institutional target by 14 points.",
  },
];

export const INDUSTRY_WATCHLIST: IndustryWatchlistItem[] = [
  {
    id: "bcom-fin",
    programme: "BCom Finance",
    gapArea: "FinTech tools",
    status: "watch",
    priorityLabel: "MEDIUM",
  },
  {
    id: "bsc-cs",
    programme: "BSc CS",
    gapArea: "Cloud/DevOps",
    status: "at_risk",
    priorityLabel: "HIGH",
  },
  {
    id: "ba-econ",
    programme: "BA Economics",
    gapArea: "Data analysis",
    status: "watch",
    priorityLabel: "MEDIUM",
  },
];
