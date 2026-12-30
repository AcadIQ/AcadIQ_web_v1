/**
 * Module 2 (Element Registry and Data Dictionary) configuration defaults.
 * Open items (fixed unit list, time rules, default owner) are marked for Surya.
 */

export const MODULE2_GROUPS = [
  "Students",
  "Faculty",
  "Finance",
  "Curriculum",
  "Outcomes",
  "Research",
  "Institution",
] as const;

export type AttributeGroup = (typeof MODULE2_GROUPS)[number];

/**
 * Fixed unit list (open item: confirm whether unit should remain fixed or free text).
 */
export const MODULE2_UNITS = [
  "number",
  "number, UG and PG, per programme",
  "number, per approved intake",
  "percentage (%)",
  "ratio",
  "fraction",
  "rupees (INR)",
  "rupees per student",
  "yes/no",
  "yes/no list",
  "yes/no and number",
  "text",
  "code, text",
  "text, date",
  "number per band",
] as const;

export type AttributeUnit = (typeof MODULE2_UNITS)[number];

export const MODULE2_VALUE_TYPES = [
  "number",
  "percentage",
  "currency",
  "boolean",
  "text",
  "structured_list",
] as const;

export type AttributeValueType = (typeof MODULE2_VALUE_TYPES)[number];

/**
 * Three canonical time rules from the spec; unclear rows from §7 use "not_confirmed"
 * and preserve original text in `source_period`.
 */
export const MODULE2_TIME_RULES = [
  { value: "one_year", label: "One year" },
  { value: "3_year_average", label: "3-year average" },
  { value: "last_5_years", label: "Last 5 years" },
  { value: "not_confirmed", label: "Not confirmed" },
] as const;

export type AttributeTimeRule = (typeof MODULE2_TIME_RULES)[number]["value"];

export const MODULE2_SOURCES = ["college", "external"] as const;
export type AttributeSource = (typeof MODULE2_SOURCES)[number];

/**
 * Attribute code format: uppercase letters/digits/underscores/hyphens/dots, 2-32 chars.
 */
export const ATTRIBUTE_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_.-]{1,31}$/;
