export interface ValidationLevel {
  level: number;
  name: string;
  costOrder: string;
  example: string;
  rule: string;
}

export interface DomainOwner {
  domain: string;
  owner: string;
  channel: string;
}

export const VALIDATION_LEVELS: ValidationLevel[] = [
  {
    level: 1,
    name: "Format",
    costOrder: "Instant schema gate",
    example: "A non-numeric value entered in a student count field",
    rule: "Enforces data types, units, date windows, and required metadata before ingestion.",
  },
  {
    level: 2,
    name: "Plausibility",
    costOrder: "Domain bounds check",
    example: "Faculty profile lists teaching experience of 120 years",
    rule: "Flags impossible ranges, negative expenditures, or ratio anomalies.",
  },
  {
    level: 3,
    name: "Cross-System Agreement",
    costOrder: "Multi-source reconciliation",
    example: "ERP shows 4,820 students while a department file shows 4,930",
    rule: "Reconciles HRMS, SIS/ERP, finance, and departmental spreadsheets.",
  },
  {
    level: 4,
    name: "Historical Consistency",
    costOrder: "Year-over-year delta",
    example: "Enrolment jumps from 4,650 to 7,900 in a single academic year",
    rule: "Compares current elements against prior reporting cycles to catch drift.",
  },
  {
    level: 5,
    name: "Evidence Sufficiency",
    costOrder: "Document verification",
    example: "Reported placement rate does not match attached placement records",
    rule: "Verifies that supporting appointment letters, ledgers, or PDFs substantiate the element.",
  },
];

export const DOMAIN_OWNERS: DomainOwner[] = [
  { domain: "Student Records", owner: "Registrar Office", channel: "SIS / ERP" },
  { domain: "Faculty Records", owner: "Human Resources", channel: "HRMS + Appointment PDFs" },
  { domain: "Research & Patents", owner: "Research Cell", channel: "Bibliographic APIs + Grants" },
  { domain: "Institutional Finance", owner: "Finance Office", channel: "Audited Ledgers" },
  { domain: "Sustainability & Energy", owner: "Sustainability Cell", channel: "Campus Sensors + Utility Bills" },
  { domain: "Placements & Progression", owner: "Placement Cell", channel: "Placement Portal + Offer Letters" },
  { domain: "NAAC / AQAR Submissions", owner: "IQAC Coordinator", channel: "Approval & Lineage Gate" },
  { domain: "NIRF Submissions", owner: "Ranking Cell", channel: "Rule Engine & Aggregates" },
];
