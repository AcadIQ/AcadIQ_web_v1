"use client";

import { Suspense, useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, GitCompare, Lock, ShieldOff } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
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
  createAttributeVersionModule2,
  deactivateAttributeModule2,
  getAttributeDetailModule2,
  getAttributeUsageModule2,
  isModule2MockAvailable,
  updateAttributeModule2,
  type AttributeDefinitionVersion,
  type AttributeRecord,
  type AttributeUsageEntry,
  type FormatMappingRecord,
} from "@/lib/api/module2";
import { useRequireSession } from "@/lib/session/useRequireSession";

function AttributeDetailContent() {
  const params = useParams<{ id: string }>();
  const attrId = params?.id ?? "";
  const session = useRequireSession({ allowedRoles: ["admin", "owner"] });
  const isAdmin = session.role === "admin";
  const mockAvailable = isModule2MockAvailable();

  const [attr, setAttr] = useState<AttributeRecord | null>(null);
  const [usage, setUsage] = useState<AttributeUsageEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  // Edit / New Version state
  const [mode, setMode] = useState<"view" | "edit" | "new_version">("view");
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [plainDefinition, setPlainDefinition] = useState("");
  const [group, setGroup] = useState<AttributeGroup>("Students");
  const [unit, setUnit] = useState<AttributeUnit>("number");
  const [valueType, setValueType] = useState<AttributeValueType>("number");
  const [allowedRange, setAllowedRange] = useState("");
  const [timeRule, setTimeRule] = useState<AttributeTimeRule>("one_year");
  const [source, setSource] = useState<AttributeSource>("college");
  const [evidenceRequired, setEvidenceRequired] = useState(true);
  const [changeNote, setChangeNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);

  const syncForm = useCallback((record: AttributeRecord) => {
    setCode(record.code);
    setTitle(record.title);
    setPlainDefinition(record.plain_definition);
    setGroup(record.group);
    setUnit(record.unit);
    setValueType(record.value_type);
    setAllowedRange(record.allowed_range);
    setTimeRule(record.time_rule);
    setSource(record.source);
    setEvidenceRequired(record.evidence_required);
    setChangeNote("");
  }, []);

  useEffect(() => {
    if (session.status !== "authenticated" || !attrId) return;
    let cancelled = false;
    void (async () => {
      if (!mockAvailable) {
        setLoading(false);
        return;
      }
      const [res, usageRes] = await Promise.all([
        getAttributeDetailModule2(attrId),
        getAttributeUsageModule2(attrId),
      ]);
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.data) {
        if (res.status === 404) setNotFound(true);
        setError(res.error ?? "Unable to load attribute.");
        return;
      }
      setAttr(res.data);
      syncForm(res.data);
      if (usageRes.ok && usageRes.data) {
        setUsage(usageRes.data);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.status, attrId, mockAvailable, syncForm]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!attr) return;
    setError(null);
    setNotice(null);
    setSaving(true);

    const payload = {
      ...(mode === "edit" && !attr.has_values ? { code } : {}),
      title,
      plain_definition: plainDefinition,
      group,
      unit,
      value_type: valueType,
      allowed_range: allowedRange,
      time_rule: timeRule,
      source,
      evidence_required: evidenceRequired,
    };

    const res =
      mode === "new_version"
        ? await createAttributeVersionModule2(attr.id, {
            ...payload,
            change_note: changeNote || `Version ${attr.current_version + 1}`,
          })
        : await updateAttributeModule2(attr.id, payload);

    setSaving(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to save changes.");
      return;
    }

    setAttr(res.data);
    syncForm(res.data);
    setNotice(
      mode === "new_version"
        ? `Saved definition version v${res.data.current_version}.`
        : "Attribute updated."
    );
    setMode("view");
  };

  const handleConfirmDeactivate = async () => {
    if (!attr) return;
    setDeactivateOpen(false);
    setError(null);
    const res = await deactivateAttributeModule2(attr.id);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to deactivate attribute.");
      return;
    }
    setAttr(res.data);
    setNotice("Attribute deactivated. Historical values remain preserved.");
  };

  const mappingColumns: DataTableColumn<FormatMappingRecord>[] = [
    {
      key: "format",
      header: "Report Format",
      render: (row) => (
        <span className="font-medium text-[#0F172A]">{row.format_label}</span>
      ),
    },
    {
      key: "code",
      header: "Mapped Code / Metric",
      render: (row) => (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-[#011F7B]">
            {row.mapped_code || "—"}
          </span>
          {row.note && (
            <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-amber-800">
              {row.note}
            </span>
          )}
        </div>
      ),
    },
  ];

  const versionColumns: DataTableColumn<AttributeDefinitionVersion>[] = [
    {
      key: "version",
      header: "Version",
      render: (row) => (
        <span className="font-mono text-xs font-semibold text-[#011F7B]">
          v{row.version}
        </span>
      ),
    },
    {
      key: "note",
      header: "Change Note",
      render: (row) => row.change_note,
    },
    {
      key: "by",
      header: "Changed By",
      render: (row) => row.changed_by,
    },
    {
      key: "at",
      header: "Date",
      render: (row) => new Date(row.changed_at).toLocaleDateString(),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MODULE 2 · ATTRIBUTE DETAIL"
      title={attr ? attr.title : "Attribute Detail"}
      subtitle={
        attr
          ? `${attr.code} · ${attr.group} · Definition v${attr.current_version}`
          : "View attribute definition, format mappings, and version history."
      }
      allowedRoles={["admin", "owner"]}
    >
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/dashboard/elements"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Element Registry
          </Link>

          {attr && (
            <div className="flex flex-wrap items-center gap-2">
              {attr.versions.length >= 2 && (
                <Link
                  href={`/dashboard/elements/${attr.id}/compare`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#154CB3]"
                >
                  <GitCompare className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
                  Compare Versions
                </Link>
              )}
              {isAdmin && mode === "view" && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      syncForm(attr);
                      setMode("edit");
                    }}
                    className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#154CB3]"
                  >
                    Edit Attribute
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      syncForm(attr);
                      setMode("new_version");
                    }}
                    className="rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
                  >
                    New Definition Version
                  </button>
                  {attr.active && (
                    <button
                      type="button"
                      onClick={() => setDeactivateOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                      Deactivate
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        {loading ? (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-sm text-[#64748B]">
            Loading attribute details...
          </div>
        ) : notFound || !attr ? (
          <AlertMessage
            tone="warning"
            title="Attribute not found"
            message="The requested attribute could not be found or you do not have access to it."
          />
        ) : mode !== "view" && isAdmin ? (
          <form
            onSubmit={handleSave}
            className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4"
          >
            <h2 className="text-base font-bold text-[#0F172A]">
              {mode === "new_version"
                ? `Create Definition Version v${attr.current_version + 1}`
                : "Edit Attribute"}
            </h2>

            {attr.has_values && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
                <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Code is locked because values already exist for this attribute.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField id="edit-code" label="Code" required>
                <input
                  id="edit-code"
                  type="text"
                  value={code}
                  disabled={attr.has_values || mode === "new_version"}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-mono uppercase disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                />
              </FormField>

              <FormField id="edit-group" label="Group" required>
                <select
                  id="edit-group"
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

            <FormField id="edit-name" label="Name" required>
              <input
                id="edit-name"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="edit-def" label="Plain Definition" required>
              <textarea
                id="edit-def"
                required
                rows={3}
                value={plainDefinition}
                onChange={(e) => setPlainDefinition(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
              />
            </FormField>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FormField id="edit-unit" label="Unit" required>
                <select
                  id="edit-unit"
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

              <FormField id="edit-type" label="Type" required>
                <select
                  id="edit-type"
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

              <FormField id="edit-range" label="Allowed Range" required>
                <input
                  id="edit-range"
                  type="text"
                  required
                  value={allowedRange}
                  onChange={(e) => setAllowedRange(e.target.value)}
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField id="edit-time" label="Time Rule" required>
                <select
                  id="edit-time"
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

              <FormField id="edit-source" label="Source" required>
                <select
                  id="edit-source"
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

            {mode === "new_version" && (
              <FormField id="edit-change-note" label="Version Change Note" required>
                <input
                  id="edit-change-note"
                  type="text"
                  required
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                  placeholder="Describe why this definition changed..."
                  className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                />
              </FormField>
            )}

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setMode("view")}
                className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0F172A]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
              >
                {saving
                  ? "Saving..."
                  : mode === "new_version"
                    ? `Save as v${attr.current_version + 1}`
                    : "Save Changes"}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-mono font-semibold text-[#154CB3]">
                    {attr.code}
                  </div>
                  <h2 className="text-lg font-bold text-[#0F172A] mt-0.5">
                    {attr.title}
                  </h2>
                  <p className="text-sm text-[#64748B] mt-1 leading-relaxed">
                    {attr.plain_definition}
                  </p>
                </div>
                <StatusBadge
                  status={attr.active ? "on_track" : "at_risk"}
                  label={attr.active ? "Active" : "Deactivated"}
                />
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-[#E2E8F0] text-xs">
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Group</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">{attr.group}</dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Unit &amp; Type</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">
                    {attr.unit} ({attr.value_type})
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Allowed Range</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">
                    {attr.allowed_range}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Time Rule</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">
                    {MODULE2_TIME_RULES.find((r) => r.value === attr.time_rule)?.label}
                    {attr.source_period ? ` (${attr.source_period})` : ""}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Source</dt>
                  <dd className="text-[#0F172A] font-medium mt-1 capitalize">
                    {attr.source}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Evidence Required</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">
                    {attr.evidence_required ? "Yes" : "No"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Code Lock</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">
                    {attr.has_values ? "Locked (values exist)" : "Editable"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#64748B] font-semibold uppercase">Owners</dt>
                  <dd className="text-[#0F172A] font-medium mt-1">
                    {attr.owners.length > 0
                      ? attr.owners.map((o) => o.full_name).join(", ")
                      : "Unassigned"}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="space-y-3">
              <h2 className="text-sm font-bold text-[#0F172A]">
                Report Format Mappings
              </h2>
              <DataTable
                caption="Report format mappings"
                columns={mappingColumns}
                rows={attr.mappings}
                rowKey={(row) => row.format_id}
                emptyMessage="No report formats mapped yet."
              />
            </div>

            <div className="space-y-3">
              <h2 className="text-sm font-bold text-[#0F172A]">
                Used in (Derived Values &amp; Formulas)
              </h2>
              {usage.length === 0 ? (
                <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 text-xs text-[#64748B]">
                  This attribute is not currently used in any derived value or report formula.
                </div>
              ) : (
                <ul className="divide-y divide-[#E2E8F0] rounded-2xl border border-[#E2E8F0] bg-white">
                  {usage.map((entry) => (
                    <li
                      key={`${entry.kind}-${entry.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                    >
                      <div className="font-semibold text-[#0F172A]">
                        {entry.name}
                        {isAdmin && entry.via_derived_name && (
                          <span className="ml-2 font-normal text-[#64748B]">
                            (via {entry.via_derived_name})
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {entry.format_label && (
                          <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-medium text-[#011F7B]">
                            {entry.format_label}
                          </span>
                        )}
                        {isAdmin && (
                          <Link
                            href={
                              entry.kind === "derived_value"
                                ? "/dashboard/elements/derived"
                                : "/dashboard/elements/formulas"
                            }
                            className="text-[11px] font-semibold text-[#154CB3] hover:underline"
                          >
                            Open
                          </Link>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-3">
              <h2 className="text-sm font-bold text-[#0F172A]">
                Definition Version History
              </h2>
              <DataTable
                caption="Definition version history"
                columns={versionColumns}
                rows={attr.versions}
                rowKey={(row) => `v-${row.version}`}
                emptyMessage="No version history available."
              />
            </div>
          </>
        )}

        <ConfirmDialog
          open={deactivateOpen}
          title="Deactivate attribute?"
          description={
            attr
              ? `Deactivate "${attr.title}" (${attr.code})? Historical values and version history are never deleted.`
              : ""
          }
          confirmLabel="Deactivate"
          tone="danger"
          onCancel={() => setDeactivateOpen(false)}
          onConfirm={() => void handleConfirmDeactivate()}
        />
      </div>
    </DashboardShell>
  );
}

export default function AttributeDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-[#64748B]">
          Loading attribute...
        </div>
      }
    >
      <AttributeDetailContent />
    </Suspense>
  );
}
