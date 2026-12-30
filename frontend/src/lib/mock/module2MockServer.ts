import {
  ATTRIBUTE_CODE_PATTERN,
  type AttributeGroup,
  type AttributeSource,
  type AttributeTimeRule,
  type AttributeUnit,
  type AttributeValueType,
} from "@/config/module2Defaults";
import {
  SEED_DERIVED_VALUES,
  SEED_NIRF_FORMULAS,
  type DerivedInputRef,
  type DerivedValueRecord,
  type FormulaParameterRef,
  type FormulaRecord,
} from "@/lib/mock/module2DerivedAndFormulasData";
import {
  IS_MOCK_ENABLED,
  getMockSession,
  type MockApiResponse,
} from "@/lib/mock/module1MockServer";

export type {
  DerivedInputRef,
  DerivedValueRecord,
  FormulaParameterRef,
  FormulaRecord,
};

export interface AttributeUsageEntry {
  kind: "derived_value" | "formula";
  id: string;
  name: string;
  format_label?: string;
  via_derived_name?: string;
}

export interface ReportFormatRecord {
  id: string;
  name: string;
  version: string;
  label: string;
  created_at: string;
}

export interface FormatMappingRecord {
  format_id: string;
  format_label: string;
  mapped_code: string;
  note?: string;
}

export interface AttributeDefinitionVersion {
  version: number;
  title: string;
  plain_definition: string;
  group: AttributeGroup;
  unit: AttributeUnit;
  value_type: AttributeValueType;
  allowed_range: string;
  time_rule: AttributeTimeRule;
  source_period: string;
  source: AttributeSource;
  evidence_required: boolean;
  changed_by: string;
  changed_at: string;
  change_note: string;
}

export interface AttributeOwnerRef {
  user_id: string;
  full_name: string;
  email: string;
  kind: "owner" | "deputy";
}

export interface AttributeRecord {
  id: string;
  code: string;
  title: string;
  plain_definition: string;
  group: AttributeGroup;
  unit: AttributeUnit;
  value_type: AttributeValueType;
  allowed_range: string;
  time_rule: AttributeTimeRule;
  source_period: string;
  source: AttributeSource;
  evidence_required: boolean;
  active: boolean;
  has_values: boolean;
  current_version: number;
  owners: AttributeOwnerRef[];
  mappings: FormatMappingRecord[];
  versions: AttributeDefinitionVersion[];
  created_at: string;
  updated_at: string;
}

export interface ListAttributesFilter {
  q?: string;
  group?: string;
  formatId?: string;
  ownerId?: string;
  active?: "all" | "active" | "inactive";
}

export interface CreateAttributeInput {
  code: string;
  title: string;
  plain_definition: string;
  group: AttributeGroup;
  unit: AttributeUnit;
  value_type: AttributeValueType;
  allowed_range: string;
  time_rule: AttributeTimeRule;
  source_period?: string;
  source: AttributeSource;
  evidence_required: boolean;
}

export interface UpdateAttributeInput {
  code?: string;
  title?: string;
  plain_definition?: string;
  group?: AttributeGroup;
  unit?: AttributeUnit;
  value_type?: AttributeValueType;
  allowed_range?: string;
  time_rule?: AttributeTimeRule;
  source_period?: string;
  source?: AttributeSource;
  evidence_required?: boolean;
}

export interface VersionDiffField {
  field: string;
  label: string;
  from_value: string;
  to_value: string;
  status: "unchanged" | "changed" | "added";
}

export interface VersionComparisonResult {
  attribute_id: string;
  code: string;
  from_version: AttributeDefinitionVersion;
  to_version: AttributeDefinitionVersion;
  diffs: VersionDiffField[];
}

function assertMockAllowed() {
  if (!IS_MOCK_ENABLED) {
    throw new Error("Module 2 mock server is disabled in production builds.");
  }
}

const OWNER_A: AttributeOwnerRef = {
  user_id: "u-a-owner",
  full_name: "Dr. Meera Nair",
  email: "owner-a@christ.edu",
  kind: "owner",
};

const OWNER_B: AttributeOwnerRef = {
  user_id: "u-a-owner-2",
  full_name: "Prof. Arvind Menon",
  email: "arvind.menon@christ.edu",
  kind: "owner",
};

const SEED_FORMATS: ReportFormatRecord[] = [
  {
    id: "fmt-nirf-2025",
    name: "NIRF",
    version: "2025",
    label: "NIRF 2025",
    created_at: "2025-01-10T09:00:00Z",
  },
  {
    id: "fmt-naac-unconfirmed",
    name: "NAAC",
    version: "version not confirmed",
    label: "NAAC (version not confirmed)",
    created_at: "2025-01-10T09:00:00Z",
  },
];

interface SeedRow {
  code: string;
  group: AttributeGroup;
  title: string;
  unit: AttributeUnit;
  value_type: AttributeValueType;
  allowed_range: string;
  time_rule: AttributeTimeRule;
  source_period: string;
  source: AttributeSource;
  evidence_required: boolean;
  nirf: string;
  naac: string;
  owners: AttributeOwnerRef[];
  active?: boolean;
  has_values?: boolean;
  second_version?: boolean;
}

const SEED_ROWS: SeedRow[] = [
  {
    code: "TMP-STU-01",
    group: "Students",
    title: "Sanctioned intake per programme",
    unit: "number, UG and PG, per programme",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · SS (NT)",
    naac: "Criterion 2",
    owners: [OWNER_A],
    has_values: true,
    second_version: true,
  },
  {
    code: "TMP-STU-02",
    group: "Students",
    title: "Students enrolled per programme and year",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · SS (NE), FSR (N)",
    naac: "Criterion 2",
    owners: [OWNER_A],
    has_values: true,
  },
  {
    code: "TMP-STU-03",
    group: "Students",
    title: "Doctoral students enrolled",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · SS (Np), FSR",
    naac: "Criterion 2/3",
    owners: [OWNER_B],
  },
  {
    code: "TMP-STU-04",
    group: "Students",
    title: "Students by gender (women and total)",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "OI · WD (NWS)",
    naac: "Criterion 7",
    owners: [OWNER_A],
  },
  {
    code: "TMP-STU-05",
    group: "Students",
    title: "Students from other states and countries",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "OI · RD",
    naac: "Criterion 2",
    owners: [OWNER_B],
  },
  {
    code: "TMP-STU-06",
    group: "Students",
    title: "Students with full tuition reimbursement or waiver",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "OI · ESCS",
    naac: "Criterion 5",
    owners: [OWNER_A],
  },
  {
    code: "TMP-STU-07",
    group: "Students",
    title: "Facilities for physically challenged students",
    unit: "yes/no list",
    value_type: "structured_list",
    allowed_range: "Yes/No checklist",
    time_rule: "not_confirmed",
    source_period: "current",
    source: "college",
    evidence_required: true,
    nirf: "OI · PCS",
    naac: "Criterion 4/7",
    owners: [OWNER_B],
  },
  {
    code: "TMP-FAC-01",
    group: "Faculty",
    title: "Full-time regular faculty",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · FSR (F)",
    naac: "Criterion 2",
    owners: [OWNER_A],
    has_values: true,
  },
  {
    code: "TMP-FAC-02",
    group: "Faculty",
    title: "Contract or ad hoc faculty who taught both semesters",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · FSR rule",
    naac: "Criterion 2",
    owners: [OWNER_B],
    active: false,
  },
  {
    code: "TMP-FAC-03",
    group: "Faculty",
    title: "Faculty with PhD or equivalent",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · FQE (FQ)",
    naac: "Criterion 2",
    owners: [OWNER_A],
  },
  {
    code: "TMP-FAC-04",
    group: "Faculty",
    title: "Faculty experience (up to 8, 8 to 15, over 15 years)",
    unit: "number per band",
    value_type: "structured_list",
    allowed_range: ">= 0 per band",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · FQE (FE)",
    naac: "Criterion 2",
    owners: [OWNER_B],
  },
  {
    code: "TMP-FAC-05",
    group: "Faculty",
    title: "Women faculty, including women in senior administrative roles",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "OI · WD (NWF)",
    naac: "Criterion 2/6/7",
    owners: [OWNER_A],
  },
  {
    code: "TMP-FIN-01",
    group: "Finance",
    title: "Capital expenditure, excluding new buildings",
    unit: "rupees (INR)",
    value_type: "currency",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "TLR · FRU (BC)",
    naac: "Criterion 4/6",
    owners: [OWNER_B],
  },
  {
    code: "TMP-FIN-02",
    group: "Finance",
    title: "Operational expenditure, excluding hostel",
    unit: "rupees (INR)",
    value_type: "currency",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "TLR · FRU (BO)",
    naac: "Criterion 4/6",
    owners: [OWNER_B],
  },
  {
    code: "TMP-CUR-01",
    group: "Curriculum",
    title: "Online courses and SWAYAM participation",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "previous year",
    source: "college",
    evidence_required: true,
    nirf: "TLR · OE",
    naac: "Criterion 1/2",
    owners: [OWNER_A],
  },
  {
    code: "TMP-CUR-02",
    group: "Curriculum",
    title:
      "Multiple entry and exit, Indian knowledge system, regional language courses, sustainable living practices",
    unit: "yes/no and number",
    value_type: "structured_list",
    allowed_range: "Yes/No + count",
    time_rule: "not_confirmed",
    source_period: "current",
    source: "college",
    evidence_required: true,
    nirf: "TLR · MIR",
    naac: "Criterion 1/7",
    owners: [OWNER_B],
  },
  {
    code: "TMP-OUT-01",
    group: "Outcomes",
    title: "Students passing university exams within programme time",
    unit: "number, per approved intake",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "GO · GUE",
    naac: "Criterion 2",
    owners: [OWNER_A],
  },
  {
    code: "TMP-OUT-02",
    group: "Outcomes",
    title: "PhDs awarded",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "GO · GPHD",
    naac: "Criterion 3",
    owners: [OWNER_B],
  },
  {
    code: "TMP-RES-01",
    group: "Research",
    title: "Research funding received",
    unit: "rupees (INR)",
    value_type: "currency",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "RP · FPPP (FPR)",
    naac: "Criterion 3",
    owners: [OWNER_A],
  },
  {
    code: "TMP-RES-02",
    group: "Research",
    title: "Consultancy income actually received",
    unit: "rupees (INR)",
    value_type: "currency",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "RP · FPPP (FPC)",
    naac: "Criterion 3",
    owners: [OWNER_B],
  },
  {
    code: "TMP-RES-03",
    group: "Research",
    title: "Executive and management development programme income",
    unit: "rupees (INR)",
    value_type: "currency",
    allowed_range: ">= 0",
    time_rule: "3_year_average",
    source_period: "3-year average",
    source: "college",
    evidence_required: true,
    nirf: "RP · FPPP (EDP/MDP)",
    naac: "Criterion 3",
    owners: [OWNER_B],
  },
  {
    code: "TMP-RES-04",
    group: "Research",
    title: "Publications, citations and retractions",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "3 years",
    source: "external",
    evidence_required: false,
    nirf: "RP · PU, QP",
    naac: "Criterion 3",
    owners: [OWNER_A],
  },
  {
    code: "TMP-RES-05",
    group: "Research",
    title: "Patents published and granted",
    unit: "number",
    value_type: "number",
    allowed_range: ">= 0",
    time_rule: "not_confirmed",
    source_period: "3 years",
    source: "external",
    evidence_required: false,
    nirf: "RP · IPR",
    naac: "Criterion 3",
    owners: [OWNER_B],
  },
  {
    code: "TMP-INS-01",
    group: "Institution",
    title: "Accreditation status and result",
    unit: "text, date",
    value_type: "text",
    allowed_range: "Valid status and date",
    time_rule: "not_confirmed",
    source_period: "current",
    source: "college",
    evidence_required: true,
    nirf: "PR",
    naac: "Output of NAAC",
    owners: [OWNER_A],
  },
  {
    code: "TMP-INS-02",
    group: "Institution",
    title: "AISHE code and institution details",
    unit: "code, text",
    value_type: "text",
    allowed_range: "Valid AISHE identifier",
    time_rule: "not_confirmed",
    source_period: "current",
    source: "college",
    evidence_required: false,
    nirf: "Institution details",
    naac: "Needed before applying",
    owners: [], // Unowned attribute
  },
];

function buildInitialAttributes(): AttributeRecord[] {
  return SEED_ROWS.map((row, idx) => {
    const id = `attr-${String(idx + 1).padStart(2, "0")}`;
    const v1: AttributeDefinitionVersion = {
      version: 1,
      title: row.title,
      plain_definition: `Master institutional definition for ${row.title.toLowerCase()} (${row.source_period}).`,
      group: row.group,
      unit: row.unit,
      value_type: row.value_type,
      allowed_range: row.allowed_range,
      time_rule: row.time_rule,
      source_period: row.source_period,
      source: row.source,
      evidence_required: row.evidence_required,
      changed_by: "Dr. Ananya Rao",
      changed_at: "2025-01-12T10:00:00Z",
      change_note: "Initial baseline definition",
    };

    const versions: AttributeDefinitionVersion[] = [v1];
    if (row.second_version) {
      versions.push({
        ...v1,
        version: 2,
        plain_definition: `Updated institutional definition for ${row.title.toLowerCase()} excluding supernumerary seats unless specified.`,
        allowed_range: ">= 1",
        changed_by: "Dr. Ananya Rao",
        changed_at: "2025-03-04T14:30:00Z",
        change_note: "Clarified supernumerary seat handling",
      });
    }

    const latest = versions[versions.length - 1];
    return {
      id,
      code: row.code,
      title: latest.title,
      plain_definition: latest.plain_definition,
      group: latest.group,
      unit: latest.unit,
      value_type: latest.value_type,
      allowed_range: latest.allowed_range,
      time_rule: latest.time_rule,
      source_period: latest.source_period,
      source: latest.source,
      evidence_required: latest.evidence_required,
      active: row.active ?? true,
      has_values: row.has_values ?? false,
      current_version: latest.version,
      owners: row.owners,
      mappings: [
        {
          format_id: "fmt-nirf-2025",
          format_label: "NIRF 2025",
          mapped_code: row.nirf,
        },
        {
          format_id: "fmt-naac-unconfirmed",
          format_label: "NAAC (version not confirmed)",
          mapped_code: row.naac,
          note: "metric number not confirmed",
        },
      ],
      versions,
      created_at: v1.changed_at,
      updated_at: latest.changed_at,
    };
  });
}

let mockFormats: ReportFormatRecord[] = structuredClone(SEED_FORMATS);
let mockAttributes: AttributeRecord[] = buildInitialAttributes();
let mockDerivedValues: DerivedValueRecord[] = structuredClone(SEED_DERIVED_VALUES);
let mockFormulas: FormulaRecord[] = structuredClone(SEED_NIRF_FORMULAS);

export function resetModule2MockServer() {
  mockFormats = structuredClone(SEED_FORMATS);
  mockAttributes = buildInitialAttributes();
  mockDerivedValues = structuredClone(SEED_DERIVED_VALUES);
  mockFormulas = structuredClone(SEED_NIRF_FORMULAS);
}

function requireModule2Actor(requireAdmin: boolean):
  | { ok: true; userId: string; email: string; role: "admin" | "owner" }
  | { ok: false; status: number; errorCode: string; error: string } {
  const session = getMockSession();
  if (!session) {
    return {
      ok: false,
      status: 401,
      errorCode: "unauthorized",
      error: "Sign in required.",
    };
  }
  if (session.role !== "admin" && session.role !== "owner") {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "Only administrators and owners can access the Element Registry.",
    };
  }
  if (requireAdmin && session.role !== "admin") {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "Administrator access is required to modify attributes or formats.",
    };
  }
  return {
    ok: true,
    userId: session.userId,
    email: session.email,
    role: session.role,
  };
}

export async function mockListAttributes(
  filter: ListAttributesFilter = {},
): Promise<MockApiResponse<{ items: AttributeRecord[]; formats: ReportFormatRecord[] }>> {
  assertMockAllowed();
  const actor = requireModule2Actor(false);
  if (!actor.ok) return actor;

  let items = mockAttributes;
  if (actor.role === "owner") {
    items = items.filter((attr) =>
      attr.owners.some((o) => o.user_id === actor.userId),
    );
  }

  const q = filter.q?.trim().toLowerCase();
  if (q) {
    items = items.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.code.toLowerCase().includes(q) ||
        a.plain_definition.toLowerCase().includes(q) ||
        a.mappings.some((m) => m.mapped_code.toLowerCase().includes(q)),
    );
  }

  if (filter.group && filter.group !== "all") {
    items = items.filter((a) => a.group === filter.group);
  }

  if (filter.formatId && filter.formatId !== "all") {
    items = items.filter((a) =>
      a.mappings.some(
        (m) => m.format_id === filter.formatId && m.mapped_code.trim().length > 0,
      ),
    );
  }

  if (filter.ownerId && filter.ownerId !== "all") {
    if (filter.ownerId === "unowned") {
      items = items.filter((a) => a.owners.length === 0);
    } else {
      items = items.filter((a) =>
        a.owners.some((o) => o.user_id === filter.ownerId),
      );
    }
  }

  if (filter.active === "active") {
    items = items.filter((a) => a.active);
  } else if (filter.active === "inactive") {
    items = items.filter((a) => !a.active);
  }

  return {
    ok: true,
    status: 200,
    data: {
      items: structuredClone(items),
      formats: structuredClone(mockFormats),
    },
  };
}

export async function mockGetAttributeDetail(
  id: string,
): Promise<MockApiResponse<AttributeRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(false);
  if (!actor.ok) return actor;

  const attr = mockAttributes.find((a) => a.id === id);
  if (!attr) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Attribute not found.",
    };
  }

  if (
    actor.role === "owner" &&
    !attr.owners.some((o) => o.user_id === actor.userId)
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "You do not have access to this attribute.",
    };
  }

  return {
    ok: true,
    status: 200,
    data: structuredClone(attr),
  };
}

export async function mockCreateAttribute(
  input: CreateAttributeInput,
): Promise<MockApiResponse<AttributeRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const normalizedCode = input.code.trim().toUpperCase();
  if (!ATTRIBUTE_CODE_PATTERN.test(normalizedCode)) {
    return {
      ok: false,
      status: 400,
      errorCode: "invalid_code",
      error:
        "Code must be 2–32 characters using uppercase letters, numbers, '.', '_' or '-'.",
    };
  }

  if (mockAttributes.some((a) => a.code.toUpperCase() === normalizedCode)) {
    return {
      ok: false,
      status: 409,
      errorCode: "duplicate_code",
      error: `Attribute code "${normalizedCode}" already exists.`,
    };
  }

  const now = new Date().toISOString();
  const v1: AttributeDefinitionVersion = {
    version: 1,
    title: input.title.trim(),
    plain_definition: input.plain_definition.trim(),
    group: input.group,
    unit: input.unit,
    value_type: input.value_type,
    allowed_range: input.allowed_range.trim() || "Unrestricted",
    time_rule: input.time_rule,
    source_period: input.source_period?.trim() || input.time_rule,
    source: input.source,
    evidence_required: input.evidence_required,
    changed_by: actor.email,
    changed_at: now,
    change_note: "Created attribute",
  };

  const created: AttributeRecord = {
    id: `attr-${Date.now()}`,
    code: normalizedCode,
    title: v1.title,
    plain_definition: v1.plain_definition,
    group: v1.group,
    unit: v1.unit,
    value_type: v1.value_type,
    allowed_range: v1.allowed_range,
    time_rule: v1.time_rule,
    source_period: v1.source_period,
    source: v1.source,
    evidence_required: v1.evidence_required,
    active: true,
    has_values: false,
    current_version: 1,
    owners: [], // Default owner is nobody
    mappings: mockFormats.map((f) => ({
      format_id: f.id,
      format_label: f.label,
      mapped_code: "",
      ...(f.id === "fmt-naac-unconfirmed"
        ? { note: "metric number not confirmed" }
        : {}),
    })),
    versions: [v1],
    created_at: now,
    updated_at: now,
  };

  mockAttributes = [created, ...mockAttributes];
  return {
    ok: true,
    status: 201,
    data: structuredClone(created),
  };
}

export async function mockUpdateAttribute(
  id: string,
  input: UpdateAttributeInput,
): Promise<MockApiResponse<AttributeRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const attr = mockAttributes.find((a) => a.id === id);
  if (!attr) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Attribute not found.",
    };
  }

  if (input.code !== undefined) {
    const nextCode = input.code.trim().toUpperCase();
    if (nextCode !== attr.code) {
      if (attr.has_values) {
        return {
          ok: false,
          status: 409,
          errorCode: "code_locked",
          error: "Code cannot be changed because values already exist for this attribute.",
        };
      }
      if (!ATTRIBUTE_CODE_PATTERN.test(nextCode)) {
        return {
          ok: false,
          status: 400,
          errorCode: "invalid_code",
          error:
            "Code must be 2–32 characters using uppercase letters, numbers, '.', '_' or '-'.",
        };
      }
      if (
        mockAttributes.some(
          (a) => a.id !== id && a.code.toUpperCase() === nextCode,
        )
      ) {
        return {
          ok: false,
          status: 409,
          errorCode: "duplicate_code",
          error: `Attribute code "${nextCode}" already exists.`,
        };
      }
      attr.code = nextCode;
    }
  }

  const now = new Date().toISOString();
  if (input.title !== undefined) attr.title = input.title.trim();
  if (input.plain_definition !== undefined) {
    attr.plain_definition = input.plain_definition.trim();
  }
  if (input.group !== undefined) attr.group = input.group;
  if (input.unit !== undefined) attr.unit = input.unit;
  if (input.value_type !== undefined) attr.value_type = input.value_type;
  if (input.allowed_range !== undefined) {
    attr.allowed_range = input.allowed_range.trim();
  }
  if (input.time_rule !== undefined) attr.time_rule = input.time_rule;
  if (input.source_period !== undefined) {
    attr.source_period = input.source_period.trim();
  }
  if (input.source !== undefined) attr.source = input.source;
  if (input.evidence_required !== undefined) {
    attr.evidence_required = input.evidence_required;
  }
  attr.updated_at = now;

  // Keep latest version snapshot aligned on non-versioned edit
  const latestIdx = attr.versions.length - 1;
  if (latestIdx >= 0) {
    attr.versions[latestIdx] = {
      ...attr.versions[latestIdx],
      title: attr.title,
      plain_definition: attr.plain_definition,
      group: attr.group,
      unit: attr.unit,
      value_type: attr.value_type,
      allowed_range: attr.allowed_range,
      time_rule: attr.time_rule,
      source_period: attr.source_period,
      source: attr.source,
      evidence_required: attr.evidence_required,
      changed_at: now,
    };
  }

  return {
    ok: true,
    status: 200,
    data: structuredClone(attr),
  };
}

export async function mockCreateAttributeVersion(
  id: string,
  input: UpdateAttributeInput & { change_note: string },
): Promise<MockApiResponse<AttributeRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const attr = mockAttributes.find((a) => a.id === id);
  if (!attr) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Attribute not found.",
    };
  }

  const now = new Date().toISOString();
  const nextVersionNum = attr.current_version + 1;
  const newVer: AttributeDefinitionVersion = {
    version: nextVersionNum,
    title: input.title?.trim() ?? attr.title,
    plain_definition: input.plain_definition?.trim() ?? attr.plain_definition,
    group: input.group ?? attr.group,
    unit: input.unit ?? attr.unit,
    value_type: input.value_type ?? attr.value_type,
    allowed_range: input.allowed_range?.trim() ?? attr.allowed_range,
    time_rule: input.time_rule ?? attr.time_rule,
    source_period: input.source_period?.trim() ?? attr.source_period,
    source: input.source ?? attr.source,
    evidence_required: input.evidence_required ?? attr.evidence_required,
    changed_by: actor.email,
    changed_at: now,
    change_note: input.change_note.trim() || `Version ${nextVersionNum}`,
  };

  attr.versions = [...attr.versions, newVer];
  attr.current_version = nextVersionNum;
  attr.title = newVer.title;
  attr.plain_definition = newVer.plain_definition;
  attr.group = newVer.group;
  attr.unit = newVer.unit;
  attr.value_type = newVer.value_type;
  attr.allowed_range = newVer.allowed_range;
  attr.time_rule = newVer.time_rule;
  attr.source_period = newVer.source_period;
  attr.source = newVer.source;
  attr.evidence_required = newVer.evidence_required;
  attr.updated_at = now;

  return {
    ok: true,
    status: 201,
    data: structuredClone(attr),
  };
}

export async function mockCompareAttributeVersions(
  id: string,
  fromVersion: number,
  toVersion: number,
): Promise<MockApiResponse<VersionComparisonResult>> {
  assertMockAllowed();
  const actor = requireModule2Actor(false);
  if (!actor.ok) return actor;

  const attr = mockAttributes.find((a) => a.id === id);
  if (!attr) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Attribute not found.",
    };
  }

  if (
    actor.role === "owner" &&
    !attr.owners.some((o) => o.user_id === actor.userId)
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "You do not have access to this attribute.",
    };
  }

  const fromVer = attr.versions.find((v) => v.version === fromVersion);
  const toVer = attr.versions.find((v) => v.version === toVersion);
  if (!fromVer || !toVer) {
    return {
      ok: false,
      status: 404,
      errorCode: "version_not_found",
      error: "Requested definition version was not found.",
    };
  }

  const fields: { key: keyof AttributeDefinitionVersion; label: string }[] = [
    { key: "title", label: "Name" },
    { key: "plain_definition", label: "Plain definition" },
    { key: "group", label: "Group" },
    { key: "unit", label: "Unit" },
    { key: "value_type", label: "Type" },
    { key: "allowed_range", label: "Allowed range" },
    { key: "time_rule", label: "Time rule" },
    { key: "source_period", label: "Source period" },
    { key: "source", label: "Source" },
    { key: "evidence_required", label: "Evidence required" },
  ];

  const diffs: VersionDiffField[] = fields.map(({ key, label }) => {
    const a = String(fromVer[key]);
    const b = String(toVer[key]);
    return {
      field: String(key),
      label,
      from_value: a,
      to_value: b,
      status: a === b ? "unchanged" : !a && b ? "added" : "changed",
    };
  });

  return {
    ok: true,
    status: 200,
    data: {
      attribute_id: attr.id,
      code: attr.code,
      from_version: structuredClone(fromVer),
      to_version: structuredClone(toVer),
      diffs,
    },
  };
}

export async function mockDeactivateAttribute(
  id: string,
): Promise<MockApiResponse<AttributeRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const attr = mockAttributes.find((a) => a.id === id);
  if (!attr) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Attribute not found.",
    };
  }

  attr.active = false;
  attr.updated_at = new Date().toISOString();
  return {
    ok: true,
    status: 200,
    data: structuredClone(attr),
  };
}

export async function mockListFormats(): Promise<
  MockApiResponse<ReportFormatRecord[]>
> {
  assertMockAllowed();
  const actor = requireModule2Actor(false);
  if (!actor.ok) return actor;
  return {
    ok: true,
    status: 200,
    data: structuredClone(mockFormats),
  };
}

export async function mockCreateFormat(input: {
  name: string;
  version: string;
}): Promise<MockApiResponse<ReportFormatRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const name = input.name.trim();
  const version = input.version.trim();
  if (!name || !version) {
    return {
      ok: false,
      status: 400,
      errorCode: "bad_request",
      error: "Format name and version are required.",
    };
  }

  const label = `${name} ${version}`;
  if (
    mockFormats.some((f) => f.label.toLowerCase() === label.toLowerCase())
  ) {
    return {
      ok: false,
      status: 409,
      errorCode: "duplicate_format",
      error: `Report format "${label}" already exists.`,
    };
  }

  const created: ReportFormatRecord = {
    id: `fmt-${Date.now()}`,
    name,
    version,
    label,
    created_at: new Date().toISOString(),
  };

  mockFormats = [...mockFormats, created];
  // Adding a format never alters existing attribute definitions; it only adds a mapping slot
  mockAttributes = mockAttributes.map((attr) => ({
    ...attr,
    mappings: [
      ...attr.mappings,
      {
        format_id: created.id,
        format_label: created.label,
        mapped_code: "",
      },
    ],
  }));

  return {
    ok: true,
    status: 201,
    data: structuredClone(created),
  };
}

export async function mockSaveFormatMappings(
  formatId: string,
  mappings: { attribute_id: string; mapped_code: string; note?: string }[],
): Promise<MockApiResponse<{ updated_count: number }>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const fmt = mockFormats.find((f) => f.id === formatId);
  if (!fmt) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Report format not found.",
    };
  }

  let updatedCount = 0;
  for (const entry of mappings) {
    const attr = mockAttributes.find((a) => a.id === entry.attribute_id);
    if (!attr) continue;
    const existing = attr.mappings.find((m) => m.format_id === formatId);
    if (existing) {
      existing.mapped_code = entry.mapped_code.trim();
      if (entry.note !== undefined) existing.note = entry.note;
    } else {
      attr.mappings.push({
        format_id: formatId,
        format_label: fmt.label,
        mapped_code: entry.mapped_code.trim(),
        ...(entry.note ? { note: entry.note } : {}),
      });
    }
    updatedCount += 1;
  }

  return {
    ok: true,
    status: 200,
    data: { updated_count: updatedCount },
  };
}

function hasDerivedCycle(
  startId: string,
  inputs: DerivedInputRef[],
): boolean {
  const visited = new Set<string>();
  const stack = inputs
    .filter((i) => i.target_type === "derived_value")
    .map((i) => i.target_id);

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === startId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const drv = mockDerivedValues.find((d) => d.id === current);
    if (drv) {
      for (const child of drv.inputs) {
        if (child.target_type === "derived_value") {
          stack.push(child.target_id);
        }
      }
    }
  }
  return false;
}

function validateInputRefs(
  refs: { target_type: string; target_id: string }[],
  disallowDeactivatedAttributes: boolean,
): { ok: true } | { ok: false; status: number; errorCode: string; error: string } {
  for (const ref of refs) {
    if (ref.target_type === "attribute") {
      const attr = mockAttributes.find((a) => a.id === ref.target_id);
      if (!attr) {
        return {
          ok: false,
          status: 400,
          errorCode: "unknown_parameter",
          error: `Unknown attribute parameter "${ref.target_id}".`,
        };
      }
      if (disallowDeactivatedAttributes && !attr.active) {
        return {
          ok: false,
          status: 400,
          errorCode: "deactivated_attribute",
          error: `Attribute "${attr.title}" is deactivated and cannot be used in new formulas.`,
        };
      }
    } else if (ref.target_type === "derived_value") {
      const drv = mockDerivedValues.find((d) => d.id === ref.target_id);
      if (!drv) {
        return {
          ok: false,
          status: 400,
          errorCode: "unknown_parameter",
          error: `Unknown derived value parameter "${ref.target_id}".`,
        };
      }
    } else {
      return {
        ok: false,
        status: 400,
        errorCode: "unknown_parameter",
        error: `Unknown parameter "${ref.target_id}".`,
      };
    }
  }
  return { ok: true };
}

export async function mockListDerivedValues(): Promise<
  MockApiResponse<DerivedValueRecord[]>
> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;
  return {
    ok: true,
    status: 200,
    data: structuredClone(mockDerivedValues),
  };
}

export async function mockCreateDerivedValue(input: {
  name: string;
  formula_text: string;
  inputs: DerivedInputRef[];
  unit: AttributeUnit;
  time_rule: AttributeTimeRule;
}): Promise<MockApiResponse<DerivedValueRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  if (!input.name.trim() || !input.formula_text.trim()) {
    return {
      ok: false,
      status: 400,
      errorCode: "bad_request",
      error: "Name and plain-text formula are required.",
    };
  }

  const check = validateInputRefs(input.inputs, true);
  if (!check.ok) return check;

  const id = `drv-${Date.now()}`;
  if (hasDerivedCycle(id, input.inputs)) {
    return {
      ok: false,
      status: 400,
      errorCode: "circular_dependency",
      error: "A derived value cannot depend on itself directly or indirectly.",
    };
  }

  const now = new Date().toISOString();
  const created: DerivedValueRecord = {
    id,
    name: input.name.trim(),
    formula_text: input.formula_text.trim(),
    inputs: structuredClone(input.inputs),
    unit: input.unit,
    time_rule: input.time_rule,
    source_period: input.time_rule,
    can_enter_manually: false,
    created_at: now,
    updated_at: now,
  };
  mockDerivedValues = [created, ...mockDerivedValues];
  return { ok: true, status: 201, data: structuredClone(created) };
}

export async function mockUpdateDerivedValue(
  id: string,
  input: {
    name?: string;
    formula_text?: string;
    inputs?: DerivedInputRef[];
    unit?: AttributeUnit;
    time_rule?: AttributeTimeRule;
  },
): Promise<MockApiResponse<DerivedValueRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const existing = mockDerivedValues.find((d) => d.id === id);
  if (!existing) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Derived value not found.",
    };
  }

  if (input.inputs) {
    const check = validateInputRefs(input.inputs, false);
    if (!check.ok) return check;
    if (hasDerivedCycle(id, input.inputs)) {
      return {
        ok: false,
        status: 400,
        errorCode: "circular_dependency",
        error: "A derived value cannot depend on itself directly or indirectly.",
      };
    }
    existing.inputs = structuredClone(input.inputs);
  }

  if (input.name !== undefined) existing.name = input.name.trim();
  if (input.formula_text !== undefined) existing.formula_text = input.formula_text.trim();
  if (input.unit !== undefined) existing.unit = input.unit;
  if (input.time_rule !== undefined) existing.time_rule = input.time_rule;
  existing.updated_at = new Date().toISOString();

  return { ok: true, status: 200, data: structuredClone(existing) };
}

function hydrateFormulaFlags(f: FormulaRecord): FormulaRecord {
  const usesDeactivated = f.parameters.some(
    (p) =>
      p.target_type === "attribute" &&
      mockAttributes.some((a) => a.id === p.target_id && !a.active),
  );
  return {
    ...structuredClone(f),
    uses_deactivated_attribute: usesDeactivated,
  };
}

export async function mockListFormulas(
  formatId?: string,
): Promise<MockApiResponse<{ items: FormulaRecord[]; formats: ReportFormatRecord[] }>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  let items = mockFormulas;
  if (formatId && formatId !== "all") {
    items = items.filter((f) => f.format_id === formatId);
  }

  return {
    ok: true,
    status: 200,
    data: {
      items: items.map(hydrateFormulaFlags),
      formats: structuredClone(mockFormats),
    },
  };
}

export async function mockCreateFormula(input: {
  name: string;
  format_id: string;
  result: string;
  plain_description: string;
  formula_text: string;
  parameters: FormulaParameterRef[];
}): Promise<MockApiResponse<FormulaRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const fmt = mockFormats.find((f) => f.id === input.format_id);
  if (!fmt) {
    return {
      ok: false,
      status: 400,
      errorCode: "bad_request",
      error: "Selected report format was not found.",
    };
  }

  if (!input.name.trim() || !input.formula_text.trim()) {
    return {
      ok: false,
      status: 400,
      errorCode: "bad_request",
      error: "Formula name and formula text are required.",
    };
  }

  const check = validateInputRefs(input.parameters, true);
  if (!check.ok) return check;

  const now = new Date().toISOString();
  const created: FormulaRecord = {
    id: `frm-${Date.now()}`,
    name: input.name.trim(),
    format_id: fmt.id,
    format_label: fmt.label,
    result: input.result.trim(),
    plain_description: input.plain_description.trim(),
    formula_text: input.formula_text.trim(),
    parameters: structuredClone(input.parameters),
    created_at: now,
    updated_at: now,
  };
  mockFormulas = [created, ...mockFormulas];
  return {
    ok: true,
    status: 201,
    data: hydrateFormulaFlags(created),
  };
}

export async function mockUpdateFormula(
  id: string,
  input: {
    name?: string;
    format_id?: string;
    result?: string;
    plain_description?: string;
    formula_text?: string;
    parameters?: FormulaParameterRef[];
  },
): Promise<MockApiResponse<FormulaRecord>> {
  assertMockAllowed();
  const actor = requireModule2Actor(true);
  if (!actor.ok) return actor;

  const existing = mockFormulas.find((f) => f.id === id);
  if (!existing) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Formula not found.",
    };
  }

  if (input.format_id !== undefined) {
    const fmt = mockFormats.find((f) => f.id === input.format_id);
    if (!fmt) {
      return {
        ok: false,
        status: 400,
        errorCode: "bad_request",
        error: "Selected report format was not found.",
      };
    }
    existing.format_id = fmt.id;
    existing.format_label = fmt.label;
  }

  if (input.parameters !== undefined) {
    const check = validateInputRefs(input.parameters, true);
    if (!check.ok) return check;
    existing.parameters = structuredClone(input.parameters);
  }

  if (input.name !== undefined) existing.name = input.name.trim();
  if (input.result !== undefined) existing.result = input.result.trim();
  if (input.plain_description !== undefined) {
    existing.plain_description = input.plain_description.trim();
  }
  if (input.formula_text !== undefined) {
    existing.formula_text = input.formula_text.trim();
  }
  existing.updated_at = new Date().toISOString();

  return {
    ok: true,
    status: 200,
    data: hydrateFormulaFlags(existing),
  };
}

export async function mockGetAttributeUsage(
  attributeId: string,
): Promise<MockApiResponse<AttributeUsageEntry[]>> {
  assertMockAllowed();
  const actor = requireModule2Actor(false);
  if (!actor.ok) return actor;

  const attr = mockAttributes.find((a) => a.id === attributeId);
  if (!attr) {
    return {
      ok: false,
      status: 404,
      errorCode: "not_found",
      error: "Attribute not found.",
    };
  }

  if (
    actor.role === "owner" &&
    !attr.owners.some((o) => o.user_id === actor.userId)
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: "forbidden",
      error: "You do not have access to this attribute.",
    };
  }

  // Direct + transitive derived values using this attribute
  const derivedMap = new Map<string, { drv: DerivedValueRecord; via?: string }>();
  for (const drv of mockDerivedValues) {
    if (
      drv.inputs.some(
        (i) => i.target_type === "attribute" && i.target_id === attributeId,
      )
    ) {
      derivedMap.set(drv.id, { drv });
    }
  }

  let added = true;
  while (added) {
    added = false;
    for (const drv of mockDerivedValues) {
      if (derivedMap.has(drv.id)) continue;
      const parent = drv.inputs.find(
        (i) => i.target_type === "derived_value" && derivedMap.has(i.target_id),
      );
      if (parent) {
        derivedMap.set(drv.id, {
          drv,
          via: derivedMap.get(parent.target_id)?.drv.name,
        });
        added = true;
      }
    }
  }

  const results: AttributeUsageEntry[] = [];
  for (const { drv, via } of derivedMap.values()) {
    results.push({
      kind: "derived_value",
      id: drv.id,
      name: drv.name,
      ...(actor.role === "admin" && via ? { via_derived_name: via } : {}),
    });
  }

  for (const frm of mockFormulas) {
    const direct = frm.parameters.some(
      (p) => p.target_type === "attribute" && p.target_id === attributeId,
    );
    const viaDerived = frm.parameters.find(
      (p) => p.target_type === "derived_value" && derivedMap.has(p.target_id),
    );
    if (direct || viaDerived) {
      results.push({
        kind: "formula",
        id: frm.id,
        name: frm.name,
        format_label: frm.format_label,
        ...(actor.role === "admin" && !direct && viaDerived
          ? { via_derived_name: derivedMap.get(viaDerived.target_id)?.drv.name }
          : {}),
      });
    }
  }

  return {
    ok: true,
    status: 200,
    data: results,
  };
}
