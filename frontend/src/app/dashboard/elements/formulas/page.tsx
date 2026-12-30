"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, Plus, X } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import {
  ParameterPicker,
  type PickedParameter,
} from "@/components/dashboard/elements/ParameterPicker";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import {
  createFormulaModule2,
  isModule2MockAvailable,
  listAttributesModule2,
  listDerivedValuesModule2,
  listFormulasModule2,
  updateFormulaModule2,
  type AttributeRecord,
  type DerivedValueRecord,
  type FormulaRecord,
  type ReportFormatRecord,
} from "@/lib/api/module2";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function FormulasPage() {
  const session = useRequireSession({ requireAdmin: true });
  const mockAvailable = isModule2MockAvailable();

  const [formulas, setFormulas] = useState<FormulaRecord[]>([]);
  const [formats, setFormats] = useState<ReportFormatRecord[]>([]);
  const [attributes, setAttributes] = useState<AttributeRecord[]>([]);
  const [derived, setDerived] = useState<DerivedValueRecord[]>([]);
  const [formatFilter, setFormatFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [formatId, setFormatId] = useState("fmt-nirf-2025");
  const [result, setResult] = useState("");
  const [plainDescription, setPlainDescription] = useState("");
  const [formulaText, setFormulaText] = useState("");
  const [parameters, setParameters] = useState<PickedParameter[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    if (session.status !== "authenticated" || !mockAvailable) return;
    const [frmRes, attrRes, drvRes] = await Promise.all([
      listFormulasModule2(formatFilter),
      listAttributesModule2({}),
      listDerivedValuesModule2(),
    ]);
    setLoading(false);
    if (!frmRes.ok || !frmRes.data) {
      setError(frmRes.error ?? "Unable to load formulas.");
      return;
    }
    setFormulas(frmRes.data.items);
    setFormats(frmRes.data.formats);
    if (attrRes.ok && attrRes.data) setAttributes(attrRes.data.items);
    if (drvRes.ok && drvRes.data) setDerived(drvRes.data);
  }, [session.status, mockAvailable, formatFilter]);

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void (async () => {
      if (!mockAvailable) {
        setLoading(false);
        return;
      }
      const [frmRes, attrRes, drvRes] = await Promise.all([
        listFormulasModule2(formatFilter),
        listAttributesModule2({}),
        listDerivedValuesModule2(),
      ]);
      if (cancelled) return;
      setLoading(false);
      if (!frmRes.ok || !frmRes.data) {
        setError(frmRes.error ?? "Unable to load formulas.");
        return;
      }
      setFormulas(frmRes.data.items);
      setFormats(frmRes.data.formats);
      if (attrRes.ok && attrRes.data) setAttributes(attrRes.data.items);
      if (drvRes.ok && drvRes.data) setDerived(drvRes.data);
    })();
    return () => {
      cancelled = true;
    };
  }, [session.status, mockAvailable, formatFilter]);

  const openCreate = () => {
    setEditingId(null);
    setName("");
    setFormatId(formats[0]?.id ?? "fmt-nirf-2025");
    setResult("");
    setPlainDescription("");
    setFormulaText("");
    setParameters([]);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (row: FormulaRecord) => {
    setEditingId(row.id);
    setName(row.name);
    setFormatId(row.format_id);
    setResult(row.result);
    setPlainDescription(row.plain_description);
    setFormulaText(row.formula_text);
    setParameters(
      row.parameters
        .filter(
          (p): p is PickedParameter =>
            p.target_type === "attribute" || p.target_type === "derived_value"
        )
    );
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    const res = editingId
      ? await updateFormulaModule2(editingId, {
          name,
          format_id: formatId,
          result,
          plain_description: plainDescription,
          formula_text: formulaText,
          parameters,
        })
      : await createFormulaModule2({
          name,
          format_id: formatId,
          result,
          plain_description: plainDescription,
          formula_text: formulaText,
          parameters,
        });
    setSubmitting(false);

    if (!res.ok || !res.data) {
      setFormError(res.error ?? "Unable to save formula.");
      return;
    }

    setModalOpen(false);
    setNotice(
      editingId
        ? `Updated formula "${res.data.name}".`
        : `Created formula "${res.data.name}".`
    );
    await loadAll();
  };

  const columns: DataTableColumn<FormulaRecord>[] = [
    {
      key: "name",
      header: "Formula",
      render: (row) => (
        <div className="space-y-1">
          <div className="font-semibold text-[#0F172A]">{row.name}</div>
          <div className="text-[11px] text-[#64748B]">
            {row.format_label} · {row.result}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {row.not_confirmed && (
              <span
                title={row.not_confirmed_reason}
                className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
              >
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                Not confirmed
              </span>
            )}
            {row.uses_deactivated_attribute && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800">
                Uses a deactivated attribute
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "formula",
      header: "Plain-Text Formula",
      render: (row) => (
        <div className="space-y-1">
          <div className="font-mono text-xs text-[#0F172A]">
            {row.formula_text}
          </div>
          <div className="text-[11px] text-[#64748B]">
            {row.plain_description}
          </div>
        </div>
      ),
    },
    {
      key: "params",
      header: "Parameters",
      render: (row) => (
        <div className="space-y-0.5 text-[11px]">
          {row.parameters.map((p, i) => (
            <div key={`${p.symbol}-${i}`}>
              <span className="font-mono font-semibold text-[#011F7B]">
                {p.symbol}
              </span>
              {p.component_note ? (
                <span className="text-amber-800"> ({p.component_note})</span>
              ) : null}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (row) => (
        <button
          type="button"
          onClick={() => openEdit(row)}
          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#011F7B] hover:border-[#154CB3]"
        >
          Edit
        </button>
      ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MODULE 2 · FORMULAS"
      title="Report Formulas"
      subtitle="Record plain-text formulas and parameters per report format and version. Module 2 never executes formulas."
      requireAdmin
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/dashboard/elements"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Element Registry
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter formulas by report format"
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

            {mockAvailable && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
              >
                <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                Add Formula
              </button>
            )}
          </div>
        </div>

        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        <DataTable
          caption="Report formulas"
          columns={columns}
          rows={formulas}
          rowKey={(row) => row.id}
          loading={loading}
          emptyMessage="No formulas recorded for this format."
        />

        {modalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              aria-hidden="true"
              className="fixed inset-0 bg-[#011F7B]/25 backdrop-blur-sm"
              onClick={() => !submitting && setModalOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="frm-modal-title"
              className="relative z-10 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-[#E2E8F0] shadow-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 id="frm-modal-title" className="text-base font-bold text-[#0F172A]">
                  {editingId ? "Edit Formula" : "Add Formula"}
                </h2>
                <button
                  type="button"
                  aria-label="Close formula dialog"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg p-1 text-[#64748B] hover:bg-[#F8FAFC]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {formError && <AlertMessage tone="error" message={formError} />}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField id="frm-name" label="Formula Name" required>
                    <input
                      id="frm-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                    />
                  </FormField>

                  <FormField id="frm-format" label="Report Format & Version" required>
                    <select
                      id="frm-format"
                      value={formatId}
                      onChange={(e) => setFormatId(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
                    >
                      {formats.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </FormField>
                </div>

                <FormField id="frm-result" label="Result" required>
                  <input
                    id="frm-result"
                    type="text"
                    required
                    value={result}
                    onChange={(e) => setResult(e.target.value)}
                    placeholder="e.g. Student strength (20 marks)"
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField id="frm-desc" label="Plain Description" required>
                  <input
                    id="frm-desc"
                    type="text"
                    required
                    value={plainDescription}
                    onChange={(e) => setPlainDescription(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField
                  id="frm-text"
                  label="Formula Text (plain text, never executed)"
                  required
                >
                  <input
                    id="frm-text"
                    type="text"
                    required
                    value={formulaText}
                    onChange={(e) => setFormulaText(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-mono"
                  />
                </FormField>

                <ParameterPicker
                  attributes={attributes}
                  derivedValues={derived}
                  value={parameters}
                  onChange={setParameters}
                />

                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-xl border border-[#E2E8F0] px-4 py-2 text-xs font-semibold text-[#0F172A]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                  >
                    {submitting ? "Saving..." : "Save Formula"}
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
