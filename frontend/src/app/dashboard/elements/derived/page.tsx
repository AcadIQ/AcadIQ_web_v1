"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Calculator, Plus, X } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import {
  ParameterPicker,
  type PickedParameter,
} from "@/components/dashboard/elements/ParameterPicker";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import {
  MODULE2_TIME_RULES,
  MODULE2_UNITS,
  type AttributeTimeRule,
  type AttributeUnit,
} from "@/config/module2Defaults";
import {
  createDerivedValueModule2,
  isModule2MockAvailable,
  listAttributesModule2,
  listDerivedValuesModule2,
  updateDerivedValueModule2,
  type AttributeRecord,
  type DerivedValueRecord,
} from "@/lib/api/module2";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function DerivedValuesPage() {
  const session = useRequireSession({ requireAdmin: true });
  const mockAvailable = isModule2MockAvailable();

  const [derived, setDerived] = useState<DerivedValueRecord[]>([]);
  const [attributes, setAttributes] = useState<AttributeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [formulaText, setFormulaText] = useState("");
  const [unit, setUnit] = useState<AttributeUnit>("percentage (%)");
  const [timeRule, setTimeRule] = useState<AttributeTimeRule>("one_year");
  const [inputs, setInputs] = useState<PickedParameter[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    if (session.status !== "authenticated" || !mockAvailable) return;
    const [drvRes, attrRes] = await Promise.all([
      listDerivedValuesModule2(),
      listAttributesModule2({}),
    ]);
    setLoading(false);
    if (!drvRes.ok || !drvRes.data) {
      setError(drvRes.error ?? "Unable to load derived values.");
      return;
    }
    setDerived(drvRes.data);
    if (attrRes.ok && attrRes.data) {
      setAttributes(attrRes.data.items);
    }
  }, [session.status, mockAvailable]);

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void (async () => {
      if (!mockAvailable) {
        setLoading(false);
        return;
      }
      const [drvRes, attrRes] = await Promise.all([
        listDerivedValuesModule2(),
        listAttributesModule2({}),
      ]);
      if (cancelled) return;
      setLoading(false);
      if (!drvRes.ok || !drvRes.data) {
        setError(drvRes.error ?? "Unable to load derived values.");
        return;
      }
      setDerived(drvRes.data);
      if (attrRes.ok && attrRes.data) {
        setAttributes(attrRes.data.items);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.status, mockAvailable]);

  const openCreate = () => {
    setEditingId(null);
    setName("");
    setFormulaText("");
    setUnit("percentage (%)");
    setTimeRule("one_year");
    setInputs([]);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (row: DerivedValueRecord) => {
    setEditingId(row.id);
    setName(row.name);
    setFormulaText(row.formula_text);
    setUnit(row.unit);
    setTimeRule(row.time_rule);
    setInputs(row.inputs);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    const res = editingId
      ? await updateDerivedValueModule2(editingId, {
          name,
          formula_text: formulaText,
          inputs,
          unit,
          time_rule: timeRule,
        })
      : await createDerivedValueModule2({
          name,
          formula_text: formulaText,
          inputs,
          unit,
          time_rule: timeRule,
        });
    setSubmitting(false);

    if (!res.ok || !res.data) {
      setFormError(res.error ?? "Unable to save derived value.");
      return;
    }

    setModalOpen(false);
    setNotice(
      editingId
        ? `Updated derived value "${res.data.name}".`
        : `Created derived value "${res.data.name}".`
    );
    await loadAll();
  };

  const columns: DataTableColumn<DerivedValueRecord>[] = [
    {
      key: "name",
      header: "Derived Value",
      render: (row) => (
        <div className="space-y-1">
          <div className="font-semibold text-[#0F172A]">{row.name}</div>
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2 py-0.5 text-[10px] font-semibold text-[#011F7B]">
              <Calculator className="h-3 w-3" aria-hidden="true" />
              Calculated only (cannot enter manually)
            </span>
            {row.not_confirmed && (
              <span
                title={row.not_confirmed_reason}
                className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
              >
                Not confirmed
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
        <span className="font-mono text-xs text-[#0F172A]">
          {row.formula_text}
        </span>
      ),
    },
    {
      key: "unit_time",
      header: "Unit & Time Rule",
      render: (row) => (
        <div className="text-xs text-[#64748B]">
          <div>{row.unit}</div>
          <div>
            {MODULE2_TIME_RULES.find((r) => r.value === row.time_rule)?.label ??
              row.time_rule}
            {row.time_rule === "not_confirmed" && row.source_period
              ? ` (${row.source_period})`
              : ""}
          </div>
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
      moduleEyebrow="MODULE 2 · DERIVED VALUES"
      title="Derived Values"
      subtitle="Calculated percentages, ratios, and averages derived from base attributes. They can never be entered by hand."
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

          {mockAvailable && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
            >
              <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
              Add Derived Value
            </button>
          )}
        </div>

        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        <DataTable
          caption="Derived values"
          columns={columns}
          rows={derived}
          rowKey={(row) => row.id}
          loading={loading}
          emptyMessage="No derived values defined yet."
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
              aria-labelledby="drv-modal-title"
              className="relative z-10 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-[#E2E8F0] shadow-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 id="drv-modal-title" className="text-base font-bold text-[#0F172A]">
                  {editingId ? "Edit Derived Value" : "Add Derived Value"}
                </h2>
                <button
                  type="button"
                  aria-label="Close derived value dialog"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg p-1 text-[#64748B] hover:bg-[#F8FAFC]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {formError && <AlertMessage tone="error" message={formError} />}

              <form onSubmit={handleSubmit} className="space-y-4">
                <FormField id="drv-name" label="Name" required>
                  <input
                    id="drv-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>

                <FormField
                  id="drv-formula"
                  label="Plain-Text Formula (stored only, never executed)"
                  required
                >
                  <input
                    id="drv-formula"
                    type="text"
                    required
                    value={formulaText}
                    onChange={(e) => setFormulaText(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm font-mono"
                  />
                </FormField>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <FormField id="drv-unit" label="Unit" required>
                    <select
                      id="drv-unit"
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

                  <FormField id="drv-time" label="Time Rule" required>
                    <select
                      id="drv-time"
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
                </div>

                <ParameterPicker
                  attributes={attributes}
                  derivedValues={derived}
                  value={inputs}
                  onChange={setInputs}
                  excludeDerivedId={editingId ?? undefined}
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
                    {submitting ? "Saving..." : "Save Derived Value"}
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
