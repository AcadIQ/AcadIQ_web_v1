"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { Layers, Plus, Search, X } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  ATTRIBUTE_CODE_PATTERN,
  MODULE2_GROUPS,
  MODULE2_SOURCES,
  MODULE2_TIME_RULES,
  MODULE2_UNITS,
  MODULE2_VALUE_TYPES,
  type AttributeGroup,
  type AttributeSource,
  type AttributeTimeRule,
  type AttributeUnit,
  type AttributeValueType,
} from "@/config/module2Defaults";
import {
  createAttributeModule2,
  isModule2MockAvailable,
  listAttributesModule2,
  type AttributeRecord,
  type ReportFormatRecord,
} from "@/lib/api/module2";
import { useRequireSession } from "@/lib/session/useRequireSession";

function formatTimeRuleLabel(rule: AttributeTimeRule, sourcePeriod: string): string {
  const found = MODULE2_TIME_RULES.find((r) => r.value === rule);
  const label = found ? found.label : rule;
  if (rule === "not_confirmed" && sourcePeriod) {
    return `${label} (${sourcePeriod})`;
  }
  return label;
}

export default function ElementRegistryPage() {
  const session = useRequireSession({ allowedRoles: ["admin", "owner"] });
  const isAdmin = session.role === "admin";
  const mockAvailable = isModule2MockAvailable();

  const [items, setItems] = useState<AttributeRecord[]>([]);
  const [formats, setFormats] = useState<ReportFormatRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("all");
  const [formatFilter, setFormatFilter] = useState("all");
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [activeFilter, setActiveFilter] = useState<"all" | "active" | "inactive">("all");

  // Create attribute modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [plainDefinition, setPlainDefinition] = useState("");
  const [group, setGroup] = useState<AttributeGroup>("Students");
  const [unit, setUnit] = useState<AttributeUnit>("number");
  const [valueType, setValueType] = useState<AttributeValueType>("number");
  const [allowedRange, setAllowedRange] = useState(">= 0");
  const [timeRule, setTimeRule] = useState<AttributeTimeRule>("one_year");
  const [source, setSource] = useState<AttributeSource>("college");
  const [evidenceRequired, setEvidenceRequired] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAttributes = useCallback(async () => {
    if (session.status !== "authenticated") return;
    if (!mockAvailable) {
      setLoading(false);
      return;
    }
    const res = await listAttributesModule2({
      q: searchQuery,
      group: groupFilter,
      formatId: formatFilter,
      ownerId: ownerFilter,
      active: activeFilter,
    });
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to load Element Registry.");
      return;
    }
    setItems(res.data.items);
    setFormats(res.data.formats);
  }, [
    session.status,
    mockAvailable,
    searchQuery,
    groupFilter,
    formatFilter,
    ownerFilter,
    activeFilter,
  ]);

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void (async () => {
      if (!mockAvailable) {
        setLoading(false);
        return;
      }
      const res = await listAttributesModule2({
        q: searchQuery,
        group: groupFilter,
        formatId: formatFilter,
        ownerId: ownerFilter,
        active: activeFilter,
      });
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.error ?? "Unable to load Element Registry.");
        return;
      }
      setItems(res.data.items);
      setFormats(res.data.formats);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    session.status,
    mockAvailable,
    searchQuery,
    groupFilter,
    formatFilter,
    ownerFilter,
    activeFilter,
  ]);

  const ownerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      for (const o of item.owners) {
        map.set(o.user_id, o.full_name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [items]);

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const normalized = code.trim().toUpperCase();
    if (!ATTRIBUTE_CODE_PATTERN.test(normalized)) {
      setFormError(
        "Code must be 2–32 characters using uppercase letters, numbers, '.', '_' or '-'."
      );
      return;
    }
    if (title.trim().length < 2) {
      setFormError("Name must be at least 2 characters.");
      return;
    }

    setSubmitting(true);
    const res = await createAttributeModule2({
      code: normalized,
      title: title.trim(),
      plain_definition: plainDefinition.trim(),
      group,
      unit,
      value_type: valueType,
      allowed_range: allowedRange.trim(),
      time_rule: timeRule,
      source,
      evidence_required: evidenceRequired,
    });
    setSubmitting(false);

    if (!res.ok || !res.data) {
      setFormError(res.error ?? "Unable to create attribute.");
      return;
    }

    setCreateOpen(false);
    setCode("");
    setTitle("");
    setPlainDefinition("");
    setNotice(`Created attribute "${res.data.title}" (${res.data.code}).`);
    await loadAttributes();
  };

  const columns: DataTableColumn<AttributeRecord>[] = [
    {
      key: "code",
      header: "Code",
      render: (row) => (
        <span className="font-mono text-xs font-semibold text-[#011F7B]">
          {row.code}
        </span>
      ),
    },
    {
      key: "name",
      header: "Name",
      render: (row) => (
        <div>
          <Link
            href={`/dashboard/elements/${row.id}`}
            className="font-semibold text-[#0F172A] hover:text-[#154CB3] hover:underline"
          >
            {row.title}
          </Link>
          <div className="text-xs text-[#64748B]">
            {row.group} · {row.unit} · v{row.current_version}
          </div>
        </div>
      ),
    },
    {
      key: "time_rule",
      header: "Time Rule",
      render: (row) => (
        <span className="text-xs text-[#0F172A]">
          {formatTimeRuleLabel(row.time_rule, row.source_period)}
        </span>
      ),
    },
    {
      key: "source",
      header: "Source",
      render: (row) => (
        <span className="inline-flex rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-medium capitalize text-[#0F172A]">
          {row.source}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.active ? "on_track" : "at_risk"}
          label={row.active ? "Active" : "Deactivated"}
        />
      ),
    },
    {
      key: "actions",
      header: "Details",
      align: "right",
      render: (row) => (
        <Link
          href={`/dashboard/elements/${row.id}`}
          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#011F7B] hover:border-[#154CB3]"
        >
          View
        </Link>
      ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MODULE 2 · ELEMENT REGISTRY"
      title="Element Registry & Data Dictionary"
      subtitle="Master list of institutional attributes mapped once to NIRF, NAAC, and future report formats."
      allowedRoles={["admin", "owner"]}
    >
      <div className="space-y-5">
        {!mockAvailable && (
          <AlertMessage
            tone="info"
            title="Proposed Module 2 endpoints not active on this backend"
            message="Attribute registry, versioning, and format mapping endpoints are documented in docs/module-2-proposed-api.md and are hidden when running against a backend that does not support them."
          />
        )}

        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        {mockAvailable && (
          <>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    aria-label="Search attributes"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search code, name, mapping..."
                    className="rounded-lg border border-[#E2E8F0] bg-white pl-8 pr-3 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Filter by group"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                >
                  <option value="all">All groups</option>
                  {MODULE2_GROUPS.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by format"
                  value={formatFilter}
                  onChange={(e) => setFormatFilter(e.target.value)}
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                >
                  <option value="all">All formats</option>
                  {formats.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>

                {isAdmin && (
                  <select
                    aria-label="Filter by owner"
                    value={ownerFilter}
                    onChange={(e) => setOwnerFilter(e.target.value)}
                    className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                  >
                    <option value="all">All owners</option>
                    <option value="unowned">Unowned</option>
                    {ownerOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  aria-label="Filter by active status"
                  value={activeFilter}
                  onChange={(e) =>
                    setActiveFilter(
                      e.target.value as "all" | "active" | "inactive"
                    )
                  }
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
                >
                  <option value="all">All statuses</option>
                  <option value="active">Active only</option>
                  <option value="inactive">Deactivated only</option>
                </select>
              </div>

              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href="/dashboard/elements/derived"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#154CB3]"
                  >
                    Derived Values
                  </Link>
                  <Link
                    href="/dashboard/elements/formulas"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#154CB3]"
                  >
                    Formulas
                  </Link>
                  <Link
                    href="/dashboard/elements/formats"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#154CB3]"
                  >
                    <Layers className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
                    Report Formats
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setFormError(null);
                      setCreateOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                    Create Attribute
                  </button>
                </div>
              )}
            </div>

            <DataTable
              caption="Element registry attributes"
              columns={columns}
              rows={items}
              rowKey={(row) => row.id}
              loading={loading}
              emptyMessage="No attributes match your current search or filter criteria."
            />
          </>
        )}

        {createOpen && isAdmin && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              aria-hidden="true"
              className="fixed inset-0 bg-[#011F7B]/25 backdrop-blur-sm"
              onClick={() => !submitting && setCreateOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-attr-title"
              className="relative z-10 w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-[#E2E8F0] shadow-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 id="create-attr-title" className="text-base font-bold text-[#0F172A]">
                  Create Attribute
                </h2>
                <button
                  type="button"
                  aria-label="Close create attribute dialog"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg p-1 text-[#64748B] hover:bg-[#F8FAFC]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {formError && <AlertMessage tone="error" message={formError} />}

              <form onSubmit={handleCreateSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField
                    id="attr-code"
                    label="Code"
                    hint="Uppercase, 2–32 chars (e.g. STU-08)"
                    required
                  >
                    <input
                      id="attr-code"
                      type="text"
                      required
                      value={code}
                      onChange={(e) => setCode(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-mono uppercase"
                    />
                  </FormField>

                  <FormField id="attr-group" label="Group" required>
                    <select
                      id="attr-group"
                      value={group}
                      onChange={(e) => setGroup(e.target.value as AttributeGroup)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                    >
                      {MODULE2_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>

                <FormField id="attr-name" label="Name" required>
                  <input
                    id="attr-name"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField id="attr-def" label="Plain Definition" required>
                  <textarea
                    id="attr-def"
                    required
                    rows={3}
                    value={plainDefinition}
                    onChange={(e) => setPlainDefinition(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <FormField id="attr-unit" label="Unit" required>
                    <select
                      id="attr-unit"
                      value={unit}
                      onChange={(e) => setUnit(e.target.value as AttributeUnit)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                    >
                      {MODULE2_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="attr-type" label="Type" required>
                    <select
                      id="attr-type"
                      value={valueType}
                      onChange={(e) =>
                        setValueType(e.target.value as AttributeValueType)
                      }
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                    >
                      {MODULE2_VALUE_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="attr-range" label="Allowed Range" required>
                    <input
                      id="attr-range"
                      type="text"
                      required
                      value={allowedRange}
                      onChange={(e) => setAllowedRange(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField id="attr-time" label="Time Rule" required>
                    <select
                      id="attr-time"
                      value={timeRule}
                      onChange={(e) =>
                        setTimeRule(e.target.value as AttributeTimeRule)
                      }
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                    >
                      {MODULE2_TIME_RULES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </FormField>

                  <FormField id="attr-source" label="Source" required>
                    <select
                      id="attr-source"
                      value={source}
                      onChange={(e) =>
                        setSource(e.target.value as AttributeSource)
                      }
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                    >
                      {MODULE2_SOURCES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#0F172A]">
                  <input
                    type="checkbox"
                    checked={evidenceRequired}
                    onChange={(e) => setEvidenceRequired(e.target.checked)}
                  />
                  Evidence required
                </label>

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0F172A]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                  >
                    {submitting ? "Creating..." : "Create Attribute"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
