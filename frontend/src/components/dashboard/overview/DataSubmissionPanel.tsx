"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FilePlus2,
  RefreshCw,
  Send,
} from "lucide-react";
import {
  createSubmission,
  getSubmissions,
  type InstitutionalSubmission,
  type SubmissionStatus,
  type SubmissionsMode,
} from "@/lib/api/submissions";
import { getSupabaseAccessToken } from "@/lib/supabase/client";

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const FRAMEWORK_OPTIONS: { code: string; label: string }[] = [
  { code: "NAAC", label: "NAAC" },
  { code: "NIRF", label: "NIRF" },
  { code: "AQAR", label: "AQAR" },
  { code: "IQAC", label: "IQAC" },
  { code: "ESG", label: "ESG / SDG" },
  { code: "GOVERNANCE", label: "Governance" },
];

const STATUS_STYLE_MAP: Record<
  SubmissionStatus,
  { label: string; classes: string }
> = {
  verified: {
    label: "Verified",
    classes: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  needs_review: {
    label: "Needs Review",
    classes: "border-[#FFBA09]/65 bg-[#FFBA09]/18 text-[#0F172A]",
  },
  pending_validation: {
    label: "Pending Validation",
    classes: "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]",
  },
};

export interface DataSubmissionPanelProps {
  className?: string;
}

/**
 * Contributor data entry and live submission log panel allowing institutional
 * owners/contributors to submit atomic metrics and evidence notes.
 */
export function DataSubmissionPanel({ className }: DataSubmissionPanelProps) {
  const [submissions, setSubmissions] = useState<InstitutionalSubmission[]>([]);
  const [mode, setMode] = useState<SubmissionsMode>("local-only");
  const [loading, setLoading] = useState(true);

  const [framework, setFramework] = useState("NAAC");
  const [elementCode, setElementCode] = useState("");
  const [metricLabel, setMetricLabel] = useState("");
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("");
  const [reportingPeriod, setReportingPeriod] = useState("AY 2025-26");
  const [evidenceNote, setEvidenceNote] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const loadSubmissions = useCallback(async () => {
    setLoading(true);
    const token = await getSupabaseAccessToken();
    const res = await getSubmissions(token);
    setSubmissions(res.items);
    setMode(res.mode);
    if (res.errorMessage && res.mode === "error") {
      setErrorMessage(res.errorMessage);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      const res = await getSubmissions(token);
      if (cancelled) {
        return;
      }
      setSubmissions(res.items);
      setMode(res.mode);
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (
      !framework.trim() ||
      !elementCode.trim() ||
      !metricLabel.trim() ||
      !value.trim() ||
      !unit.trim() ||
      !reportingPeriod.trim()
    ) {
      setErrorMessage(
        "Complete Framework, Element Code, Metric Label, Value, Unit, and Reporting Period.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const token = await getSupabaseAccessToken();
      const res = await createSubmission(
        {
          framework,
          elementCode,
          metricLabel,
          value,
          unit,
          reportingPeriod,
          evidenceNote,
        },
        token,
      );

      if (!res.ok || !res.item) {
        setErrorMessage(
          res.errorMessage ?? "Unable to record institutional data submission.",
        );
        return;
      }

      setSubmissions((prev) => [res.item!, ...prev]);
      setMode(res.mode);
      setElementCode("");
      setMetricLabel("");
      setValue("");
      setUnit("");
      setEvidenceNote("");
      setStatusMessage(
        `Submitted "${res.item.metricLabel}" (${res.item.elementCode}) for validation.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to submit institutional data right now.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Institutional data submission"
      className={[
        "bg-white/75 backdrop-blur-md border border-white/80 rounded-xl shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden flex flex-col",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="h-[3px] w-full bg-[#011F7B]" aria-hidden="true" />

      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
            aria-hidden="true"
          >
            <FilePlus2 className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
              Institutional Data Submission
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Submit atomic framework elements and evidence notes into the
              5-level validation queue
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${CLAY_SHADOW} ${
              mode === "live"
                ? "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]"
                : "border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B]"
            }`}
          >
            {mode === "live" ? "API Synced" : "Institutional Session"}
          </span>

          <button
            type="button"
            onClick={loadSubmissions}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF]/90 px-3 py-1 text-xs font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#F8FAFC] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      <div className="p-5 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Submission Form */}
        <form
          onSubmit={handleSubmit}
          aria-label="Submit institutional data form"
          className="xl:col-span-5 space-y-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-4"
        >
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 border-l-[3px] border-red-500 bg-red-50 pl-3 pr-2.5 py-2 text-xs font-medium text-red-700"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{errorMessage}</span>
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              className="flex items-start gap-2 border-l-[3px] border-[#154CB3] bg-[#FFFFFF] pl-3 pr-2.5 py-2 text-xs font-medium text-[#011F7B]"
            >
              <CheckCircle2
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#154CB3]"
                aria-hidden="true"
              />
              <span>{statusMessage}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="submission-framework"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Framework
              </label>
              <select
                id="submission-framework"
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                disabled={submitting}
                className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              >
                {FRAMEWORK_OPTIONS.map((fw) => (
                  <option key={fw.code} value={fw.code}>
                    {fw.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="submission-element-code"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Element Code
              </label>
              <input
                id="submission-element-code"
                type="text"
                required
                disabled={submitting}
                placeholder="NAAC-2.4.2"
                value={elementCode}
                onChange={(e) => setElementCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="submission-metric-label"
              className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
            >
              Metric Label
            </label>
            <input
              id="submission-metric-label"
              type="text"
              required
              disabled={submitting}
              placeholder="Full-Time Faculty with Doctoral Degree"
              value={metricLabel}
              onChange={(e) => setMetricLabel(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="submission-value"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Value
              </label>
              <input
                id="submission-value"
                type="text"
                required
                disabled={submitting}
                placeholder="412"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs font-mono text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <div>
              <label
                htmlFor="submission-unit"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Unit
              </label>
              <input
                id="submission-unit"
                type="text"
                required
                disabled={submitting}
                placeholder="faculty"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <div>
              <label
                htmlFor="submission-reporting-period"
                className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Reporting Period
              </label>
              <input
                id="submission-reporting-period"
                type="text"
                required
                disabled={submitting}
                placeholder="AY 2025-26"
                value={reportingPeriod}
                onChange={(e) => setReportingPeriod(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="submission-evidence-note"
              className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
            >
              Evidence Note
            </label>
            <textarea
              id="submission-evidence-note"
              rows={2}
              disabled={submitting}
              placeholder="Reference HRMS extract, audited ledger, or signed appointment PDFs"
              value={evidenceNote}
              onChange={(e) => setEvidenceNote(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className={`w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#011F7B] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] ${CLAY_SHADOW}`}
          >
            <Send className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
            {submitting ? "Submitting Record..." : "Submit Institutional Data"}
          </button>
        </form>

        {/* Live Submitted Records List */}
        <div className="xl:col-span-7 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
              Submitted Institutional Records
            </h3>
            <span
              className={`inline-flex items-center rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/18 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums ${CLAY_SHADOW}`}
            >
              {submissions.length} records
            </span>
          </div>

          {loading ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/80 px-4 py-8 text-center text-xs text-[#64748B]">
              Loading institutional submissions...
            </div>
          ) : submissions.length === 0 ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/80 px-4 py-8 text-center text-xs text-[#64748B]">
              No institutional data records submitted yet. Use the form to add
              your first record.
            </div>
          ) : (
            <ul
              aria-label="Submitted institutional data records"
              className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF]/85 overflow-hidden"
            >
              {submissions.map((item) => {
                const statusStyle = STATUS_STYLE_MAP[item.status];
                return (
                  <li
                    key={item.id}
                    className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors hover:bg-[#F8FAFC]/70"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-full border border-[#154CB3]/25 bg-[#154CB3]/8 px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B]">
                          {item.framework}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-[#154CB3] tabular-nums">
                          {item.elementCode}
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                          {item.reportingPeriod}
                        </span>
                      </div>

                      <div className="text-sm font-semibold text-[#0F172A]">
                        {item.metricLabel}
                      </div>

                      {item.evidenceNote && (
                        <p className="text-xs text-[#64748B] leading-relaxed">
                          {item.evidenceNote}
                        </p>
                      )}
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <div className="font-mono text-sm font-bold text-[#011F7B] tabular-nums">
                        {item.value}{" "}
                        <span className="text-xs font-medium text-[#64748B]">
                          {item.unit}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusStyle.classes} ${CLAY_SHADOW}`}
                      >
                        {statusStyle.label}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

export default DataSubmissionPanel;
