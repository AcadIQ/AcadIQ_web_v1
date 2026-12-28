"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Plus, Save } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import {
  createFormatModule2,
  isModule2MockAvailable,
  listAttributesModule2,
  saveFormatMappingsModule2,
  type AttributeRecord,
  type ReportFormatRecord,
} from "@/lib/api/module2";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function ReportFormatsPage() {
  const session = useRequireSession({ requireAdmin: true });
  const mockAvailable = isModule2MockAvailable();

  const [formats, setFormats] = useState<ReportFormatRecord[]>([]);
  const [attributes, setAttributes] = useState<AttributeRecord[]>([]);
  const [selectedFormatId, setSelectedFormatId] = useState<string>("");
  const [draftCodes, setDraftCodes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [formatName, setFormatName] = useState("");
  const [formatVersion, setFormatVersion] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const hydrateDrafts = useCallback(
    (attrs: AttributeRecord[], formatId: string) => {
      const next: Record<string, string> = {};
      for (const a of attrs) {
        const m = a.mappings.find((item) => item.format_id === formatId);
        next[a.id] = m?.mapped_code ?? "";
      }
      setDraftCodes(next);
    },
    []
  );

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void (async () => {
      if (!mockAvailable) {
        setLoading(false);
        return;
      }
      const res = await listAttributesModule2({});
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.error ?? "Unable to load report formats.");
        return;
      }
      setFormats(res.data.formats);
      setAttributes(res.data.items);
      const firstId = res.data.formats[0]?.id ?? "";
      setSelectedFormatId(firstId);
      if (firstId) hydrateDrafts(res.data.items, firstId);
    })();
    return () => {
      cancelled = true;
    };
  }, [session.status, mockAvailable, hydrateDrafts]);

  const handleAddFormat = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    const res = await createFormatModule2({
      name: formatName,
      version: formatVersion,
    });
    setSubmitting(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to add report format.");
      return;
    }
    const created = res.data;
    setFormatName("");
    setFormatVersion("");
    const listRes = await listAttributesModule2({});
    if (listRes.ok && listRes.data) {
      setFormats(listRes.data.formats);
      setAttributes(listRes.data.items);
      setSelectedFormatId(created.id);
      hydrateDrafts(listRes.data.items, created.id);
    }
    setNotice(
      `Added format "${created.label}". Attribute definitions remain unchanged.`
    );
  };

  const handleSaveMappings = async () => {
    if (!selectedFormatId) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);
    const payload = attributes.map((a) => ({
      attribute_id: a.id,
      mapped_code: draftCodes[a.id] ?? "",
    }));
    const res = await saveFormatMappingsModule2(selectedFormatId, payload);
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error ?? "Unable to save format mappings.");
      return;
    }
    setNotice("Saved format mappings.");
  };

  const columns: DataTableColumn<AttributeRecord>[] = [
    {
      key: "code",
      header: "Attribute Code",
      render: (row) => (
        <span className="font-mono text-xs font-semibold text-[#011F7B]">
          {row.code}
        </span>
      ),
    },
    {
      key: "name",
      header: "Name",
      render: (row) => row.title,
    },
    {
      key: "mapping",
      header: "Mapped Format Code",
      render: (row) => (
        <input
          type="text"
          aria-label={`Mapping for ${row.title}`}
          value={draftCodes[row.id] ?? ""}
          onChange={(e) =>
            setDraftCodes((prev) => ({ ...prev, [row.id]: e.target.value }))
          }
          placeholder="Enter format code..."
          className="w-56 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-mono text-[#0F172A]"
        />
      ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MODULE 2 · REPORT FORMATS"
      title="Report Formats & Mappings"
      subtitle="Add report format versions and map attributes without modifying master definitions."
      requireAdmin
    >
      <div className="space-y-6">
        <Link
          href="/dashboard/elements"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Element Registry
        </Link>

        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        {mockAvailable && (
          <>
            <form
              onSubmit={handleAddFormat}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4"
            >
              <h2 className="text-sm font-bold text-[#0F172A]">
                Add Report Format &amp; Version
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField id="format-name" label="Format Name" required>
                  <input
                    id="format-name"
                    type="text"
                    required
                    value={formatName}
                    onChange={(e) => setFormatName(e.target.value)}
                    placeholder="e.g. QS Asia"
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>
                <FormField id="format-version" label="Version" required>
                  <input
                    id="format-version"
                    type="text"
                    required
                    value={formatVersion}
                    onChange={(e) => setFormatVersion(e.target.value)}
                    placeholder="e.g. 2026"
                    className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
                  />
                </FormField>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                Add Format
              </button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4">
              <label className="text-xs font-semibold text-[#0F172A]">
                <span className="mr-2">Select Format to Map:</span>
                <select
                  aria-label="Select report format"
                  value={selectedFormatId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedFormatId(nextId);
                    hydrateDrafts(attributes, nextId);
                  }}
                  className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs"
                >
                  {formats.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                disabled={submitting || !selectedFormatId}
                onClick={() => void handleSaveMappings()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                Save Mappings
              </button>
            </div>

            <DataTable
              caption="Attribute format mappings"
              columns={columns}
              rows={attributes}
              rowKey={(row) => row.id}
              loading={loading}
              emptyMessage="No attributes available to map."
            />
          </>
        )}
      </div>
    </DashboardShell>
  );
}
