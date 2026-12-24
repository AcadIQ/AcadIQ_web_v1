"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FilePlus2,
  Lock,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { SkeletonCard } from "@/components/ui/SkeletonCard";
import {
  createSubmission,
  getSubmissionVersion,
  listSubmissions,
  SubmissionsApiError,
  updateSubmissionStatus,
} from "@/lib/api/submissions";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";
import { useSessionDraft } from "@/lib/session/useSessionDraft";
import { getSupabaseAccessToken } from "@/lib/supabase/client";
import type { SubmissionRecord, SubmissionStatus } from "@/types/institutional";

const FRAMEWORK_OPTIONS: { code: string; label: string }[] = [
  { code: "NAAC", label: "NAAC" },
  { code: "NIRF", label: "NIRF" },
  { code: "ESG", label: "ESG" },
  { code: "AQAR", label: "AQAR" },
  { code: "IQAC", label: "IQAC" },
  { code: "GOVERNANCE", label: "Governance" },
];

const STATUS_STYLE_MAP: Record<
  SubmissionStatus,
  { label: string; classes: string }
> = {
  draft: {
    label: "Draft",
    classes: "border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]",
  },
  submitted: {
    label: "Submitted",
    classes: "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]",
  },
  verified: {
    label: "Verified",
    classes: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  needs_review: {
    label: "Needs Review",
    classes: "border-[#FFBA09]/65 bg-[#FFBA09]/20 text-[#0F172A]",
  },
  rejected: {
    label: "Rejected",
    classes: "border-red-200 bg-red-50 text-red-800",
  },
};

const FORMULA_TRIGGER_REGEX = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and applies RFC 4180
 * double-quote escaping for CSV exports.
 */
export function sanitizeCsvCell(rawValue: unknown): string {
  const str =
    rawValue === null || rawValue === undefined ? "" : String(rawValue);
  const safe = FORMULA_TRIGGER_REGEX.test(str) ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Serializes visible submission records into an RFC 4180 CSV document with
 * formula-injection neutralization applied to every cell.
 */
export function buildSubmissionsCsv(rows: SubmissionRecord[]): string {
  const headers = [
    "ID",
    "Framework",
    "Element Code",
    "Metric Label",
    "Value",
    "Unit",
    "Reporting Period",
    "Status",
    "Submitted By",
    "Verified By",
    "Evidence Note",
    "Review Note",
    "Created At",
  ];

  const lines = [headers.map(sanitizeCsvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.framework_code,
        row.element_code,
        row.metric_label,
        row.metric_value,
        row.unit,
        row.reporting_period,
        row.status,
        row.submitted_by_name,
        row.verified_by_name ?? "",
        row.evidence_note,
        row.review_note ?? "",
        row.created_at,
      ]
        .map(sanitizeCsvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}

function triggerCsvDownload(csvContent: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return;
  }
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute(
    "download",
    `acadiq-submissions-${new Date().toISOString().slice(0, 10)}.csv`,
  );
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Shape shared by our error helpers, from anything a submissions call can throw. */
function describeThrown(err: unknown) {
  return err instanceof SubmissionsApiError
    ? {
        status: err.status,
        errorCode: err.code,
        error: err.message,
        referenceCode: err.referenceCode,
      }
    : { error: err instanceof Error ? err.message : undefined };
}

type SubmissionDraft = {
  framework: string;
  elementCode: string;
  metricLabel: string;
  value: string;
  unit: string;
  reportingPeriod: string;
  evidenceNote: string;
};

const EMPTY_SUBMISSION: SubmissionDraft = {
  framework: "NAAC",
  elementCode: "",
  metricLabel: "",
  value: "",
  unit: "",
  reportingPeriod: "2025-26",
  evidenceNote: "",
};

export interface SubmissionPermissions {
  canWrite: boolean;
  canVerify: boolean;
  isAdmin: boolean;
  currentUserId?: string | null;
}

export interface DataSubmissionPanelProps {
  submissions?: SubmissionRecord[];
  total?: number;
  loading?: boolean;
  error?: string | null;
  permissions?: SubmissionPermissions;
  frameworkFilter?: string;
  onFrameworkFilterChange?: (framework: string) => void;
  onRefresh?: () => void | Promise<void>;
  onDataChanged?: () => void | Promise<void>;
  onFilterChange?: (filter: {
    framework: string;
    status: string;
    q: string;
  }) => void;
  className?: string;
}

const DEFAULT_PERMISSIONS: SubmissionPermissions = {
  canWrite: true,
  canVerify: true,
  isAdmin: false,
  currentUserId: null,
};

/**
 * Institutional data submission and verification workspace with server-backed
 * search/filtering, sanitized CSV export, Draft/Submit creation, and
 * reviewer/admin verification actions.
 */
export function DataSubmissionPanel({
  submissions: controlledSubmissions,
  total: controlledTotal,
  loading: controlledLoading,
  error: controlledError,
  permissions = DEFAULT_PERMISSIONS,
  frameworkFilter: controlledFrameworkFilter,
  onFrameworkFilterChange,
  onRefresh,
  onDataChanged,
  onFilterChange,
  className,
}: DataSubmissionPanelProps) {
  const isControlled = controlledSubmissions !== undefined;
  const headingId = useId();

  const [internalSubmissions, setInternalSubmissions] = useState<
    SubmissionRecord[]
  >([]);
  const [internalTotal, setInternalTotal] = useState<number>(0);
  const [internalLoading, setInternalLoading] = useState<boolean>(!isControlled);
  const [internalError, setInternalError] = useState<string | null>(null);

  const [internalFrameworkFilter, setInternalFrameworkFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const activeFrameworkFilter =
    controlledFrameworkFilter !== undefined
      ? controlledFrameworkFilter
      : internalFrameworkFilter;

  // Kept per person in this tab, so an ended session does not lose typed work.
  const { draft, setDraft, clearDraftKey } = useSessionDraft<SubmissionDraft>(
    permissions.currentUserId,
    "data_submission",
    EMPTY_SUBMISSION,
  );
  const {
    framework,
    elementCode,
    metricLabel,
    value,
    unit,
    reportingPeriod,
    evidenceNote,
  } = draft;
  const editDraft = (change: Partial<SubmissionDraft>) =>
    setDraft((prev) => ({ ...prev, ...change }));
  const handleAuthError = useAuthErrorHandler();

  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<RequestFailure | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [flaggingId, setFlaggingId] = useState<string | null>(null);
  const [reviewNoteDraft, setReviewNoteDraft] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const fetchStandalone = useCallback(
    async (
      filter: { framework: string; status: string; q: string },
      signal?: AbortSignal,
    ) => {
      try {
        const token = await getSupabaseAccessToken();
        const res = await listSubmissions(
          {
            framework: filter.framework || undefined,
            status: filter.status || undefined,
            q: filter.q || undefined,
            limit: 50,
          },
          token,
          { signal },
        );
        if (signal?.aborted) {
          return;
        }
        setInternalSubmissions(res.submissions);
        setInternalTotal(res.total);
        setInternalError(null);
      } catch (err) {
        if (signal?.aborted) {
          return;
        }
        setInternalError(
          err instanceof Error
            ? err.message
            : "Unable to load institutional submissions.",
        );
      } finally {
        if (!signal?.aborted) {
          setInternalLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (isControlled) {
      return;
    }
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void fetchStandalone(
          {
            framework: "",
            status: "",
            q: "",
          },
          controller.signal,
        );
      }
    });
    return () => {
      controller.abort();
    };
  }, [isControlled, fetchStandalone]);

  const effectiveSubmissions = useMemo(
    () => (isControlled ? controlledSubmissions : internalSubmissions),
    [isControlled, controlledSubmissions, internalSubmissions],
  );
  const effectiveLoading = isControlled
    ? Boolean(controlledLoading)
    : internalLoading;
  const effectiveError = isControlled ? controlledError : internalError;

  const visibleSubmissions = useMemo(() => {
    const qNorm = searchQuery.trim().toLowerCase();
    const fwNorm = activeFrameworkFilter.trim().toUpperCase();
    const statusNorm = statusFilter.trim().toLowerCase();

    return effectiveSubmissions.filter((item) => {
      if (fwNorm && item.framework_code.toUpperCase() !== fwNorm) {
        return false;
      }
      if (statusNorm && item.status.toLowerCase() !== statusNorm) {
        return false;
      }
      if (qNorm) {
        const haystack = [
          item.element_code,
          item.metric_label,
          item.evidence_note,
          item.submitted_by_name,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(qNorm)) {
          return false;
        }
      }
      return true;
    });
  }, [
    effectiveSubmissions,
    activeFrameworkFilter,
    statusFilter,
    searchQuery,
  ]);

  const notifyFilterChange = (next: {
    framework: string;
    status: string;
    q: string;
  }) => {
    onFilterChange?.(next);
  };

  const handleFrameworkFilterSelect = (nextFramework: string) => {
    if (onFrameworkFilterChange) {
      onFrameworkFilterChange(nextFramework);
    } else {
      setInternalFrameworkFilter(nextFramework);
    }
    notifyFilterChange({
      framework: nextFramework,
      status: statusFilter,
      q: searchQuery,
    });
  };

  const handleStatusFilterSelect = (nextStatus: string) => {
    setStatusFilter(nextStatus);
    notifyFilterChange({
      framework: activeFrameworkFilter,
      status: nextStatus,
      q: searchQuery,
    });
  };

  const handleSearchChange = (nextQ: string) => {
    setSearchQuery(nextQ);
    notifyFilterChange({
      framework: activeFrameworkFilter,
      status: statusFilter,
      q: nextQ,
    });
  };

  const handleRefreshClick = async () => {
    if (onRefresh) {
      await onRefresh();
    } else {
      setInternalLoading(true);
      setInternalError(null);
      await fetchStandalone({
        framework: activeFrameworkFilter,
        status: statusFilter,
        q: searchQuery,
      });
    }
  };

  const submitRecord = async (targetStatus: "draft" | "submitted") => {
    setActionError(null);
    setStatusMessage(null);

    if (
      !framework.trim() ||
      !elementCode.trim() ||
      !metricLabel.trim() ||
      !value.trim() ||
      !reportingPeriod.trim()
    ) {
      setActionError({
        message:
          "Complete Framework, Element Code, Metric Label, Value, and Reporting Period.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const token = await getSupabaseAccessToken();
      const created = await createSubmission(
        {
          framework_code: framework,
          element_code: elementCode,
          metric_label: metricLabel,
          metric_value: value,
          unit,
          reporting_period: reportingPeriod,
          evidence_note: evidenceNote,
          status: targetStatus,
        },
        token,
      );

      if (!isControlled) {
        setInternalSubmissions((prev) => [created, ...prev]);
        setInternalTotal((prev) => prev + 1);
      }

      clearDraftKey("elementCode");
      clearDraftKey("metricLabel");
      clearDraftKey("value");
      clearDraftKey("unit");
      clearDraftKey("evidenceNote");
      setStatusMessage(
        targetStatus === "draft"
          ? `Saved "${created.metric_label}" (${created.element_code}) as draft.`
          : `Submitted "${created.metric_label}" (${created.element_code}) for verification.`,
      );

      if (onDataChanged) {
        await onDataChanged();
      }
    } catch (err) {
      const failure = describeThrown(err);
      if (handleAuthError(failure)) return;
      setActionError(
        toRequestFailure(
          failure,
          "Unable to record institutional data submission.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitRecord("submitted");
  };

  const handleVerify = async (item: SubmissionRecord) => {
    setActionError(null);
    setStatusMessage(null);
    setUpdatingId(item.id);
    try {
      const token = await getSupabaseAccessToken();
      const updated = await updateSubmissionStatus(
        item.id,
        { status: "verified", seen_at: getSubmissionVersion(item) },
        token,
      );
      if (!isControlled) {
        setInternalSubmissions((prev) =>
          prev.map((row) => (row.id === updated.id ? updated : row)),
        );
      }
      setStatusMessage(
        `Verified "${updated.metric_label}" (${updated.element_code}).`,
      );
      if (onDataChanged) {
        await onDataChanged();
      }
    } catch (err) {
      const failure = describeThrown(err);
      if (handleAuthError(failure)) return;
      const shown = toRequestFailure(
        failure,
        "Unable to verify institutional submission.",
      );
      setActionError(
        failure.status === 403
          ? { ...shown, message: `Verification blocked (403): ${shown.message}` }
          : shown,
      );
      // Someone saved a newer value: show it, so it can be checked first.
      if (failure.errorCode === "value_changed") void handleRefreshClick();
    } finally {
      setUpdatingId(null);
    }
  };

  const handleFlagSubmit = async (item: SubmissionRecord) => {
    setActionError(null);
    setStatusMessage(null);

    const note = reviewNoteDraft.trim();
    if (!note) {
      setActionError({
        message:
          "Provide a review note explaining why this submission needs review.",
      });
      return;
    }

    setUpdatingId(item.id);
    try {
      const token = await getSupabaseAccessToken();
      const updated = await updateSubmissionStatus(
        item.id,
        { status: "needs_review", review_note: note },
        token,
      );
      if (!isControlled) {
        setInternalSubmissions((prev) =>
          prev.map((row) => (row.id === updated.id ? updated : row)),
        );
      }
      setFlaggingId(null);
      setReviewNoteDraft("");
      setStatusMessage(
        `Flagged "${updated.metric_label}" (${updated.element_code}) as Needs Review.`,
      );
      if (onDataChanged) {
        await onDataChanged();
      }
    } catch (err) {
      const failure = describeThrown(err);
      if (handleAuthError(failure)) return;
      setActionError(
        toRequestFailure(failure, "Unable to update submission status."),
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const totalBadgeCount =
    isControlled && controlledTotal !== undefined
      ? Math.max(visibleSubmissions.length, controlledTotal)
      : Math.max(visibleSubmissions.length, internalTotal);

  return (
    <Card
      id="data-submission-workspace"
      className={["flex flex-col", className].filter(Boolean).join(" ")}
      aria-labelledby={headingId}
    >
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
            aria-hidden="true"
          >
            <FilePlus2 className="h-4 w-4" />
          </span>
          <div>
            <h2
              id={headingId}
              className="text-base font-semibold tracking-tight text-[#0F172A]"
            >
              Institutional Data Submission
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Submit atomic framework metrics, export filtered records, and
              complete reviewer verification
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              triggerCsvDownload(buildSubmissionsCsv(visibleSubmissions))
            }
            disabled={visibleSubmissions.length === 0}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void handleRefreshClick()}
            disabled={effectiveLoading}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${effectiveLoading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="p-5 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Submission Form */}
        <div className="xl:col-span-5">
          {!permissions.canWrite ? (
            <div
              role="status"
              className="flex items-start gap-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#475569]"
            >
              <Lock
                className="mt-0.5 h-4 w-4 shrink-0 text-[#011F7B]"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold text-[#0F172A]">
                  Read-only submission access
                </p>
                <p className="leading-relaxed">
                  Your current role can inspect and export verified institutional
                  records, while creating new entries requires contributor
                  write permissions.
                </p>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleFormSubmit}
              aria-label="Submit institutional data form"
              className="space-y-3.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4"
            >
              <h3 className="text-sm font-semibold text-[#0F172A]">
                New record submission
              </h3>

              {actionError && (
                <ErrorBanner
                  {...actionError}
                  className="py-2.5 text-xs"
                />
              )}

              {statusMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-[#154CB3]/25 bg-white px-3 py-2.5 text-xs font-medium text-[#011F7B]"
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
                    className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
                  >
                    Framework
                  </label>
                  <select
                    id="submission-framework"
                    value={framework}
                    onChange={(e) => editDraft({ framework: e.target.value })}
                    disabled={submitting}
                    className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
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
                    className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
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
                    onChange={(e) => editDraft({ elementCode: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="submission-metric-label"
                  className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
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
                  onChange={(e) => editDraft({ metricLabel: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="submission-value"
                    className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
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
                    onChange={(e) => editDraft({ value: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="submission-unit"
                    className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
                  >
                    Unit
                  </label>
                  <input
                    id="submission-unit"
                    type="text"
                    disabled={submitting}
                    placeholder="faculty"
                    value={unit}
                    onChange={(e) => editDraft({ unit: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="submission-reporting-period"
                    className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
                  >
                    Reporting Period
                  </label>
                  <input
                    id="submission-reporting-period"
                    type="text"
                    required
                    disabled={submitting}
                    placeholder="2025-26"
                    value={reportingPeriod}
                    onChange={(e) => editDraft({ reportingPeriod: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-mono text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="submission-evidence-note"
                  className="block text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]"
                >
                  Evidence Note
                </label>
                <textarea
                  id="submission-evidence-note"
                  rows={2}
                  disabled={submitting}
                  placeholder="Reference HRMS extract, audited ledger, or signed appointment PDFs"
                  value={evidenceNote}
                  onChange={(e) => editDraft({ evidenceNote: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submitRecord("draft")}
                  className="flex-1 cursor-pointer inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#154CB3] hover:text-[#011F7B] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
                >
                  Save Draft
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-[2] cursor-pointer inline-flex items-center justify-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {submitting ? "Submitting..." : "Submit for Review"}
                  </span>
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Live Submitted Records List + Filters */}
        <div className="xl:col-span-7 flex flex-col gap-3">
          {!permissions.canWrite && actionError && (
            <ErrorBanner {...actionError} className="py-2.5 text-xs" />
          )}

          {!permissions.canWrite && statusMessage && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-[#154CB3]/25 bg-[#F8FAFC] px-3 py-2.5 text-xs font-medium text-[#011F7B]"
            >
              <CheckCircle2
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#154CB3]"
                aria-hidden="true"
              />
              <span>{statusMessage}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#0F172A]">
              Submitted Institutional Records
            </h3>
            <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums">
              {visibleSubmissions.length} of {totalBadgeCount} records
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="relative sm:col-span-6">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
                aria-hidden="true"
              />
              <input
                id="submissions-search"
                type="search"
                aria-label="Search submissions"
                placeholder="Search code, metric, or evidence..."
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                className="w-full rounded-lg border border-[#E2E8F0] bg-white pl-8 pr-3 py-1.5 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <div className="sm:col-span-3">
              <select
                id="submissions-filter-framework"
                aria-label="Filter by framework"
                value={activeFrameworkFilter}
                onChange={(e) => handleFrameworkFilterSelect(e.target.value)}
                className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              >
                <option value="">All frameworks</option>
                {FRAMEWORK_OPTIONS.map((fw) => (
                  <option key={fw.code} value={fw.code}>
                    {fw.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3">
              <select
                id="submissions-filter-status"
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => handleStatusFilterSelect(e.target.value)}
                className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              >
                <option value="">All statuses</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="verified">Verified</option>
                <option value="needs_review">Needs Review</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>

          {effectiveLoading ? (
            <SkeletonCard
              variant="table"
              rows={4}
              label="Loading institutional submissions"
              className="shadow-none"
            />
          ) : effectiveError ? (
            <ErrorBanner
              title="Unable to load institutional submissions"
              message={effectiveError}
              onRetry={() => void handleRefreshClick()}
            />
          ) : visibleSubmissions.length === 0 ? (
            <EmptyState
              title="No matching institutional records"
              description={
                effectiveSubmissions.length === 0
                  ? "No institutional metrics have been submitted yet. Add your first element using the submission form."
                  : "Adjust your search query, framework filter, or status filter to view matching records."
              }
              icon={FilePlus2}
              actionLabel={
                activeFrameworkFilter || statusFilter || searchQuery
                  ? "Clear filters"
                  : undefined
              }
              onAction={
                activeFrameworkFilter || statusFilter || searchQuery
                  ? () => {
                      handleFrameworkFilterSelect("");
                      setStatusFilter("");
                      setSearchQuery("");
                      notifyFilterChange({ framework: "", status: "", q: "" });
                    }
                  : undefined
              }
              className="border-dashed shadow-none"
            />
          ) : (
            <ul
              aria-label="Submitted institutional data records"
              className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white overflow-hidden"
            >
              {visibleSubmissions.map((item) => {
                const statusStyle =
                  STATUS_STYLE_MAP[item.status] ?? STATUS_STYLE_MAP.submitted;
                const isSelfSubmitted =
                  Boolean(permissions.currentUserId) &&
                  item.submitted_by === permissions.currentUserId;
                const isUpdating = updatingId === item.id;
                const isFlagging = flaggingId === item.id;

                return (
                  <li
                    key={item.id}
                    className="px-4 py-3.5 space-y-2.5 transition-colors hover:bg-[#F8FAFC]/75"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-full border border-[#154CB3]/25 bg-[#154CB3]/8 px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B]">
                            {item.framework_code}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-[#154CB3] tabular-nums">
                            {item.element_code}
                          </span>
                          <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
                            {item.reporting_period}
                          </span>
                        </div>

                        <div className="text-sm font-semibold text-[#0F172A]">
                          {item.metric_label}
                        </div>

                        {item.evidence_note && (
                          <p className="text-xs text-[#64748B] leading-relaxed">
                            {item.evidence_note}
                          </p>
                        )}

                        {item.review_note && (
                          <p className="text-xs font-medium text-[#0F172A] rounded-lg border border-[#FFBA09]/55 bg-[#FFBA09]/12 px-2.5 py-1">
                            Review note: {item.review_note}
                          </p>
                        )}

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                          {item.submitted_by_name && (
                            <span>Submitted by {item.submitted_by_name}</span>
                          )}
                          {item.verified_by_name && (
                            <span>Reviewed by {item.verified_by_name}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                        <div className="font-mono text-sm font-bold text-[#011F7B] tabular-nums">
                          {item.metric_value}{" "}
                          {item.unit && (
                            <span className="text-xs font-medium text-[#64748B]">
                              {item.unit}
                            </span>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusStyle.classes}`}
                        >
                          {statusStyle.label}
                        </span>
                      </div>
                    </div>

                    {permissions.canVerify && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#F1F5F9]">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.status !== "verified" && (
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => void handleVerify(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
                            >
                              <ShieldCheck
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              <span>Verify</span>
                            </button>
                          )}

                          {item.status !== "needs_review" && (
                            <button
                              type="button"
                              disabled={isUpdating}
                              onClick={() => {
                                setFlaggingId(isFlagging ? null : item.id);
                                setReviewNoteDraft(item.review_note ?? "");
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[#FFBA09]/60 bg-[#FFBA09]/15 px-2.5 py-1 text-[11px] font-semibold text-[#0F172A] transition-colors hover:bg-[#FFBA09]/25 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
                            >
                              <AlertTriangle
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                              <span>Flag Needs Review</span>
                            </button>
                          )}
                        </div>

                        {isSelfSubmitted && !permissions.isAdmin && (
                          <span className="text-[11px] text-[#64748B]">
                            4-eyes rule: peer review required
                          </span>
                        )}
                      </div>
                    )}

                    {isFlagging && (
                      <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-2">
                        <label
                          htmlFor={`review-note-${item.id}`}
                          className="block text-[11px] font-semibold text-[#0F172A]"
                        >
                          Review note (required)
                        </label>
                        <input
                          id={`review-note-${item.id}`}
                          type="text"
                          value={reviewNoteDraft}
                          onChange={(e) => setReviewNoteDraft(e.target.value)}
                          placeholder="Explain why this record needs review..."
                          className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setFlaggingId(null);
                              setReviewNoteDraft("");
                            }}
                            className="cursor-pointer rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#475569] hover:bg-[#F8FAFC]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => void handleFlagSubmit(item)}
                            className="cursor-pointer rounded-lg bg-[#011F7B] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                          >
                            Confirm Flag
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}

export default DataSubmissionPanel;
