import type { AttributeTimeRule, AttributeUnit } from "@/config/module2Defaults";

export interface DerivedInputRef {
  symbol: string;
  target_type: "attribute" | "derived_value";
  target_id: string;
  time_rule: AttributeTimeRule;
  component_note?: string;
}

export interface DerivedValueRecord {
  id: string;
  name: string;
  formula_text: string;
  inputs: DerivedInputRef[];
  unit: AttributeUnit;
  time_rule: AttributeTimeRule;
  source_period: string;
  can_enter_manually: false;
  not_confirmed?: boolean;
  not_confirmed_reason?: string;
  created_at: string;
  updated_at: string;
}

export interface FormulaParameterRef {
  symbol: string;
  target_type: "attribute" | "derived_value" | "section_score";
  target_id: string;
  time_rule: AttributeTimeRule;
  component_note?: string;
}

export interface FormulaRecord {
  id: string;
  name: string;
  format_id: string;
  format_label: string;
  result: string;
  plain_description: string;
  formula_text: string;
  parameters: FormulaParameterRef[];
  not_confirmed?: boolean;
  not_confirmed_reason?: string;
  uses_deactivated_attribute?: boolean;
  created_at: string;
  updated_at: string;
}

export const SEED_DERIVED_VALUES: DerivedValueRecord[] = [
  {
    id: "drv-01",
    name: "Total student strength for ratio (N)",
    formula_text: "NT + Np",
    inputs: [
      {
        symbol: "NT",
        target_type: "attribute",
        target_id: "attr-01",
        time_rule: "not_confirmed",
      },
      {
        symbol: "Np",
        target_type: "attribute",
        target_id: "attr-03",
        time_rule: "not_confirmed",
      },
    ],
    unit: "number",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-02",
    name: "Faculty-student ratio",
    formula_text: "F ÷ N",
    inputs: [
      {
        symbol: "F",
        target_type: "attribute",
        target_id: "attr-08",
        time_rule: "not_confirmed",
      },
      {
        symbol: "N",
        target_type: "derived_value",
        target_id: "drv-01",
        time_rule: "not_confirmed",
      },
    ],
    unit: "ratio",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-03",
    name: "Faculty required at 1:15 (FRQ)",
    formula_text: "larger of N ÷ 15 and F",
    inputs: [
      {
        symbol: "N",
        target_type: "derived_value",
        target_id: "drv-01",
        time_rule: "not_confirmed",
      },
      {
        symbol: "F",
        target_type: "attribute",
        target_id: "attr-08",
        time_rule: "not_confirmed",
      },
    ],
    unit: "number",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-04",
    name: "Percentage of faculty with PhD",
    formula_text: "faculty with PhD ÷ F × 100",
    inputs: [
      {
        symbol: "PhD faculty",
        target_type: "attribute",
        target_id: "attr-10",
        time_rule: "not_confirmed",
      },
      {
        symbol: "F",
        target_type: "attribute",
        target_id: "attr-08",
        time_rule: "not_confirmed",
      },
    ],
    unit: "percentage (%)",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    not_confirmed: true,
    not_confirmed_reason:
      "Section 5 divides by full-time faculty (F); Section 6 (FRA) divides by required or actual faculty, whichever is higher.",
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-05",
    name: "Percentage of women students",
    formula_text: "women students ÷ all students × 100",
    inputs: [
      {
        symbol: "Students by gender",
        target_type: "attribute",
        target_id: "attr-04",
        time_rule: "not_confirmed",
        component_note: "Uses women students and total students from this attribute",
      },
    ],
    unit: "percentage (%)",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-06",
    name: "Percentage of women faculty",
    formula_text: "women faculty ÷ F × 100",
    inputs: [
      {
        symbol: "NWF count",
        target_type: "attribute",
        target_id: "attr-12",
        time_rule: "not_confirmed",
      },
      {
        symbol: "F",
        target_type: "attribute",
        target_id: "attr-08",
        time_rule: "not_confirmed",
      },
    ],
    unit: "percentage (%)",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-07",
    name: "Share of students from other states and countries",
    formula_text: "students from other states (or countries) ÷ enrolled",
    inputs: [
      {
        symbol: "Other states or countries",
        target_type: "attribute",
        target_id: "attr-05",
        time_rule: "not_confirmed",
        component_note: "Separate counts for other states and other countries",
      },
      {
        symbol: "NE",
        target_type: "attribute",
        target_id: "attr-02",
        time_rule: "not_confirmed",
      },
    ],
    unit: "fraction",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-08",
    name: "Capital and operational spend per student (BC, BO)",
    formula_text: "yearly spend ÷ students, averaged over 3 years",
    inputs: [
      {
        symbol: "Capital spend",
        target_type: "attribute",
        target_id: "attr-13",
        time_rule: "3_year_average",
      },
      {
        symbol: "Operational spend",
        target_type: "attribute",
        target_id: "attr-14",
        time_rule: "3_year_average",
      },
      {
        symbol: "Students",
        target_type: "attribute",
        target_id: "attr-02",
        time_rule: "not_confirmed",
      },
    ],
    unit: "rupees per student",
    time_rule: "3_year_average",
    source_period: "3-year average",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "drv-09",
    name: "Percentage of students with full tuition waiver",
    formula_text: "students with waiver ÷ enrolled × 100",
    inputs: [
      {
        symbol: "Nesc count",
        target_type: "attribute",
        target_id: "attr-06",
        time_rule: "not_confirmed",
      },
      {
        symbol: "NE",
        target_type: "attribute",
        target_id: "attr-02",
        time_rule: "not_confirmed",
      },
    ],
    unit: "percentage (%)",
    time_rule: "not_confirmed",
    source_period: "previous year",
    can_enter_manually: false,
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
];

export const SEED_NIRF_FORMULAS: FormulaRecord[] = [
  {
    id: "frm-01",
    name: "NIRF 2025 SS",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Student strength (20 marks)",
    plain_description: "Student strength including sanctioned intake, enrolled UG/PG students, and doctoral students.",
    formula_text: "SS = f(NT, NE) × 15 + f(Np) × 5",
    parameters: [
      { symbol: "NT", target_type: "attribute", target_id: "attr-01", time_rule: "not_confirmed" },
      { symbol: "NE", target_type: "attribute", target_id: "attr-02", time_rule: "not_confirmed" },
      { symbol: "Np", target_type: "attribute", target_id: "attr-03", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-02",
    name: "NIRF 2025 FSR",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Faculty-student ratio (25 marks)",
    plain_description: "Faculty-student ratio with emphasis on permanent faculty; zero below 1:50.",
    formula_text: "FSR = 25 × [15 × (F ÷ N)], N = NT + Np; zero below 1:50",
    parameters: [
      { symbol: "F", target_type: "attribute", target_id: "attr-08", time_rule: "not_confirmed" },
      {
        symbol: "F (contract, taught both semesters)",
        target_type: "attribute",
        target_id: "attr-09",
        time_rule: "not_confirmed",
      },
      { symbol: "N", target_type: "derived_value", target_id: "drv-01", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-03",
    name: "NIRF 2025 FQE",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Faculty qualification and experience (20 marks)",
    plain_description: "Combined metric for faculty with PhD (full at 95%) and faculty experience bands.",
    formula_text: "FQE = FQ + FE; FQ from % with PhD (full at 95%); FE from experience bands up to 8, 8 to 15, over 15 years",
    parameters: [
      { symbol: "% with PhD", target_type: "derived_value", target_id: "drv-04", time_rule: "not_confirmed" },
      {
        symbol: "Experience bands",
        target_type: "attribute",
        target_id: "attr-11",
        time_rule: "not_confirmed",
        component_note: "Needs 3 bands separately: up to 8, 8 to 15, over 15 years",
      },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-04",
    name: "NIRF 2025 FRU",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Financial resources and utilisation (20 marks)",
    plain_description: "Capital and operational expenditure per student averaged over 3 years.",
    formula_text: "FRU = 5 × f(BC) + 15 × f(BO)",
    parameters: [
      {
        symbol: "BC, BO",
        target_type: "derived_value",
        target_id: "drv-08",
        time_rule: "3_year_average",
        component_note: "BC (capital spend per student) and BO (operational spend per student)",
      },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-05",
    name: "NIRF 2025 OE",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Online education (10 marks)",
    plain_description: "Online completion of syllabus and exams, and SWAYAM participation.",
    formula_text: "OE = f(OE)",
    parameters: [
      { symbol: "OE", target_type: "attribute", target_id: "attr-15", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-06",
    name: "NIRF 2025 MIR",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Multiple entry/exit, IKS, regional language, sustainable living (5 marks)",
    plain_description: "Composite score across MEE, IKS, regional language courses, and sustainable living practices.",
    formula_text: "MIR = 5 × (MEE + IKS + RL + SLP)",
    parameters: [
      {
        symbol: "MEE, IKS, RL, SLP",
        target_type: "attribute",
        target_id: "attr-16",
        time_rule: "not_confirmed",
        component_note: "Needs MEE, IKS, RL, and SLP components separately",
      },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-07",
    name: "NIRF 2025 PU",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Publications (35 marks)",
    plain_description: "Combined metric for weighted publications and retracted publications per FRQ.",
    formula_text: "PU = 35 × f(P ÷ FRQ) − 7.5 × f(Pret)",
    parameters: [
      {
        symbol: "P, Pret",
        target_type: "attribute",
        target_id: "attr-22",
        time_rule: "not_confirmed",
        component_note: "P (weighted publications) and Pret (retracted publications)",
      },
      { symbol: "FRQ", target_type: "derived_value", target_id: "drv-03", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-08",
    name: "NIRF 2025 QP",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Quality of publications (35 marks)",
    plain_description: "Combined metric for citations per FRQ, top 25 percentile share, and retracted citations.",
    formula_text: "QP = 20 × f(CC ÷ FRQ) + 15 × f(TOP25P ÷ P) − 7.5 × f(Cret)",
    parameters: [
      {
        symbol: "CC, TOP25P, Cret",
        target_type: "attribute",
        target_id: "attr-22",
        time_rule: "not_confirmed",
        component_note: "CC (citations), TOP25P (top 25% citations), Cret (retracted citations), and P",
      },
      { symbol: "FRQ", target_type: "derived_value", target_id: "drv-03", time_rule: "not_confirmed" },
    ],
    not_confirmed: true,
    not_confirmed_reason:
      "Section 5 has 20 × f(CC ÷ FRQ) + 15 × f(TOP25P ÷ P) − 7.5 × f(Cret); Section 6 has 20 × ... + 20 × ... − 5 × ...",
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-09",
    name: "NIRF 2025 IPR",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "IPR and patents (15 marks)",
    plain_description: "Patents granted and published over the previous three years.",
    formula_text: "IPR = IPG + IPP; IPG = 10 × f(granted), IPP = 5 × f(published)",
    parameters: [
      {
        symbol: "Patents",
        target_type: "attribute",
        target_id: "attr-23",
        time_rule: "not_confirmed",
        component_note: "Patents granted (PG) and patents published (PP) separately",
      },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-10",
    name: "NIRF 2025 FPPP",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Projects, practice, executive development (15 marks)",
    plain_description: "Research funding, consultancy income, and executive/management development income.",
    formula_text: "FPPP = FPR + FPC + EDP/MDP, 5 marks each",
    parameters: [
      { symbol: "FPR", target_type: "attribute", target_id: "attr-19", time_rule: "3_year_average" },
      { symbol: "FPC", target_type: "attribute", target_id: "attr-20", time_rule: "3_year_average" },
      { symbol: "EDP/MDP", target_type: "attribute", target_id: "attr-21", time_rule: "3_year_average" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-11",
    name: "NIRF 2025 GUE",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "University examinations (60 marks)",
    plain_description: "Students passing university examinations within stipulated programme time.",
    formula_text: "GUE = 60 × min[Ng ÷ 80, 1]",
    parameters: [
      { symbol: "Ng", target_type: "attribute", target_id: "attr-17", time_rule: "3_year_average" },
    ],
    not_confirmed: true,
    not_confirmed_reason:
      "GUE expects a percentage of students passing, but the attribute is a number and no derived value converts it.",
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-12",
    name: "NIRF 2025 GPHD",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "PhD graduates (40 marks)",
    plain_description: "Average number of PhDs awarded over the previous three years.",
    formula_text: "GPHD = 40 × f(Nphd)",
    parameters: [
      { symbol: "Nphd", target_type: "attribute", target_id: "attr-18", time_rule: "3_year_average" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-13",
    name: "NIRF 2025 RD",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Region diversity (30 marks)",
    plain_description: "Share of students from other states and from other countries.",
    formula_text: "RD = 25 × (fraction from other states) + 5 × (fraction from other countries)",
    parameters: [
      {
        symbol: "Share",
        target_type: "derived_value",
        target_id: "drv-07",
        time_rule: "not_confirmed",
        component_note: "Fraction from other states and fraction from other countries separately",
      },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-14",
    name: "NIRF 2025 WD",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Women diversity (30 marks)",
    plain_description: "Percentage of women students and women faculty.",
    formula_text: "WD = 15 × (NWS ÷ 50) + 15 × (NWF ÷ 20)",
    parameters: [
      { symbol: "NWS", target_type: "derived_value", target_id: "drv-05", time_rule: "not_confirmed" },
      { symbol: "NWF", target_type: "derived_value", target_id: "drv-06", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-15",
    name: "NIRF 2025 ESCS",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Economically and socially challenged students (20 marks)",
    plain_description: "Percentage of students receiving full tuition fee reimbursement.",
    formula_text: "ESCS = 20 × f(Nesc)",
    parameters: [
      { symbol: "Nesc", target_type: "derived_value", target_id: "drv-09", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-16",
    name: "NIRF 2025 PCS",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Facilities for physically challenged students (20 marks)",
    plain_description: "Full marks for full facilities; otherwise proportional.",
    formula_text: "Full marks for full facilities; otherwise proportional",
    parameters: [
      { symbol: "Facilities", target_type: "attribute", target_id: "attr-07", time_rule: "not_confirmed" },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-17",
    name: "NIRF 2025 PR",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Perception (100 marks)",
    plain_description: "Universities: 70% peer perception survey plus 30% accreditation.",
    formula_text: "Universities: 70% peer perception + 30% accreditation",
    parameters: [
      {
        symbol: "Accreditation",
        target_type: "attribute",
        target_id: "attr-24",
        time_rule: "not_confirmed",
        component_note: "30% accreditation component; peer perception survey score is external",
      },
    ],
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
  {
    id: "frm-18",
    name: "NIRF 2025 Overall",
    format_id: "fmt-nirf-2025",
    format_label: "NIRF 2025",
    result: "Overall NIRF score",
    plain_description: "Weighted sum of the five NIRF parameter scores (each out of 100).",
    formula_text: "0.30 × TLR + 0.30 × RP + 0.20 × GO + 0.10 × OI + 0.10 × PR",
    parameters: [
      {
        symbol: "TLR, RP, GO, OI, PR",
        target_type: "section_score",
        target_id: "nirf-section-scores",
        time_rule: "not_confirmed",
        component_note: "Five NIRF parameter section scores (each out of 100)",
      },
    ],
    not_confirmed: true,
    not_confirmed_reason:
      "Parameters TLR, RP, GO, OI, PR represent section score outputs rather than base attributes or derived values.",
    created_at: "2025-01-12T10:00:00Z",
    updated_at: "2025-01-12T10:00:00Z",
  },
];
