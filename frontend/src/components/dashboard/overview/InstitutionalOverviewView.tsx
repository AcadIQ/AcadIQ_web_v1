"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Clock,
  Database,
  FileCheck2,
  RefreshCw,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { SkeletonCard } from "@/components/ui/SkeletonCard";
import { fetchAuthMe, type AuthMeResponse } from "@/lib/api/auth";
import {
  fetchInstitutionalOverview,
  OverviewApiError,
} from "@/lib/api/overview";
import {
  listSubmissions,
  SubmissionsApiError,
} from "@/lib/api/submissions";
import { getSupabaseAccessToken } from "@/lib/supabase/client";
import type {
  InstitutionalOverviewPayload,
  SubmissionRecord,
} from "@/types/institutional";
import {
  DataSubmissionPanel,
  type SubmissionPermissions,
} from "./DataSubmissionPanel";
import { DataConfidenceMixCard } from "./DataConfidenceMixCard";
import { FrameworkReadinessCard } from "./FrameworkReadinessCard";
import { KeyObservationsCard } from "./KeyObservationsCard";
import { KpiSummaryStrip } from "./KpiSummaryStrip";

export interface InstitutionalOverviewViewProps {
  className?: string;
}

const UPDATED_TIMESTAMP_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
  timeZone: "UTC",
});

function formatUpdatedTimestamp(isoString: string): string {
  if (!isoString) {
    return "Not synced";
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return `${UPDATED_TIMESTAMP_FORMATTER.format(date)} UTC`;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

function derivePermissions(me: AuthMeResponse | null): SubmissionPermissions {
  if (!me) {
    return {
      canWrite: true,
      canVerify: true,
      isAdmin: false,
      currentUserId: null,
    };
  }
  const isAdmin = Boolean(me.is_admin || me.role === "admin");
  const perms = Array.isArray(me.permissions) ? me.permissions : [];
  const hasWrite =
    isAdmin ||
    perms.some((p) => p.action === "write" && p.resource === "record") ||
    me.role === "owner" ||
    me.role === "reviewer";
  const hasVerify =
    isAdmin ||
    perms.some((p) => p.action === "verify" && p.resource === "record") ||
    me.role === "reviewer";

  return {
    canWrite: hasWrite,
    canVerify: hasVerify,
    isAdmin,
    currentUserId: me.user_id,
  };
}

/**
 * Module 01 Institutional Overview composite layout driven 100% by live
 * `/api/v1/institutional/overview` and `/api/v1/submissions` API responses.
 */
export function InstitutionalOverviewView({
  className,
}: InstitutionalOverviewViewProps) {
  const [overview, setOverview] = useState<InstitutionalOverviewPayload | null>(
    null,
  );
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<{
    status: number;
    code: string;
    message: string;
  } | null>(null);

  const [submissions, setSubmissions] = useState<SubmissionRecord[]>([]);
  const [submissionsTotal, setSubmissionsTotal] = useState(0);
  const [submissionsLoading, setSubmissionsLoading] = useState(true);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);

  const [permissions, setPermissions] = useState<SubmissionPermissions>(() =>
    derivePermissions(null),
  );
  const [selectedFramework, setSelectedFramework] = useState<string | null>(
    null,
  );
  const [submissionFilter, setSubmissionFilter] = useState<{
    framework: string;
    status: string;
    q: string;
  }>({ framework: "", status: "", q: "" });
  const [refreshing, setRefreshing] = useState(false);

  const submissionSectionRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef(submissionFilter);

  useEffect(() => {
    filterRef.current = submissionFilter;
  }, [submissionFilter]);

  const loadAll = useCallback(
    async (
      signal?: AbortSignal,
      activeFilter?: { framework: string; status: string; q: string },
    ) => {
      const filterToUse = activeFilter ?? filterRef.current;

      const token = await getSupabaseAccessToken();
      if (signal?.aborted) {
        return;
      }

      if (!token) {
        setOverview(null);
        setOverviewError({
          status: 401,
          code: "unauthorized",
          message:
            "Sign in with your institutional account to load live overview and submission data.",
        });
        setOverviewLoading(false);
        setSubmissions([]);
        setSubmissionsTotal(0);
        setSubmissionsError(
          "Sign in with your institutional account to load submissions.",
        );
        setSubmissionsLoading(false);
        return;
      }

      const [overviewOutcome, submissionsOutcome, authOutcome] =
        await Promise.allSettled([
          fetchInstitutionalOverview(token, { signal }),
          listSubmissions(
            {
              framework: filterToUse.framework || undefined,
              status: filterToUse.status || undefined,
              q: filterToUse.q || undefined,
              limit: 50,
            },
            token,
            { signal },
          ),
          fetchAuthMe(token),
        ]);

      if (signal?.aborted) {
        return;
      }

      if (overviewOutcome.status === "fulfilled") {
        setOverview(overviewOutcome.value.data);
        setOverviewError(null);
      } else if (!isAbortError(overviewOutcome.reason)) {
        const err = overviewOutcome.reason;
        if (err instanceof OverviewApiError) {
          setOverviewError({
            status: err.status,
            code: err.code,
            message: err.message,
          });
        } else {
          setOverviewError({
            status: 0,
            code: "unknown_error",
            message:
              err instanceof Error
                ? err.message
                : "Unable to load institutional overview.",
          });
        }
      }
      setOverviewLoading(false);

      if (submissionsOutcome.status === "fulfilled") {
        setSubmissions(submissionsOutcome.value.submissions);
        setSubmissionsTotal(submissionsOutcome.value.total);
        setSubmissionsError(null);
      } else if (!isAbortError(submissionsOutcome.reason)) {
        const err = submissionsOutcome.reason;
        setSubmissionsError(
          err instanceof SubmissionsApiError || err instanceof Error
            ? err.message
            : "Unable to load institutional submissions.",
        );
      }
      setSubmissionsLoading(false);

      if (
        authOutcome.status === "fulfilled" &&
        authOutcome.value.ok &&
        authOutcome.value.data
      ) {
        setPermissions(derivePermissions(authOutcome.value.data));
      }
    },
    [],
  );

  const loadFilteredSubmissions = useCallback(
    async (
      filter: { framework: string; status: string; q: string },
      signal?: AbortSignal,
    ) => {
      setSubmissionsLoading(true);
      setSubmissionsError(null);
      try {
        const token = await getSupabaseAccessToken();
        if (signal?.aborted) {
          return;
        }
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
        setSubmissions(res.submissions);
        setSubmissionsTotal(res.total);
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) {
          return;
        }
        setSubmissionsError(
          err instanceof Error
            ? err.message
            : "Unable to load institutional submissions.",
        );
      } finally {
        if (!signal?.aborted) {
          setSubmissionsLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        void loadAll(controller.signal);
      }
    });
    return () => {
      controller.abort();
    };
  }, [loadAll]);

  const handleRefreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      await loadAll();
    } finally {
      setRefreshing(false);
    }
  }, [loadAll]);

  const filterAbortRef = useRef<AbortController | null>(null);
  const handleSubmissionFilterChange = useCallback(
    (nextFilter: { framework: string; status: string; q: string }) => {
      setSubmissionFilter(nextFilter);
      filterAbortRef.current?.abort();
      const controller = new AbortController();
      filterAbortRef.current = controller;
      void loadFilteredSubmissions(nextFilter, controller.signal);
    },
    [loadFilteredSubmissions],
  );

  useEffect(() => {
    return () => {
      filterAbortRef.current?.abort();
    };
  }, []);

  const scrollToSubmissions = useCallback((frameworkCode?: string) => {
    if (frameworkCode) {
      const next = { ...filterRef.current, framework: frameworkCode };
      setSubmissionFilter(next);
      filterAbortRef.current?.abort();
      const controller = new AbortController();
      filterAbortRef.current = controller;
      void loadFilteredSubmissions(next, controller.signal);
    }
    submissionSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, [loadFilteredSubmissions]);

  const wrapperClasses = ["flex flex-col gap-6", className]
    .filter(Boolean)
    .join(" ");

  if (overviewLoading && !overview) {
    return (
      <div className={wrapperClasses}>
        <SkeletonCard
          variant="panel"
          label="Loading institutional overview header"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <SkeletonCard variant="kpi" />
          <SkeletonCard variant="kpi" />
          <SkeletonCard variant="kpi" />
          <SkeletonCard variant="kpi" />
          <SkeletonCard variant="kpi" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7">
            <SkeletonCard variant="panel" label="Loading framework readiness" />
          </div>
          <div className="lg:col-span-5">
            <SkeletonCard variant="panel" label="Loading data confidence mix" />
          </div>
        </div>
        <SkeletonCard
          variant="table"
          rows={4}
          label="Loading institutional submissions"
        />
      </div>
    );
  }

  if (overviewError && !overview) {
    const errorTitle =
      overviewError.status === 401
        ? "Session authentication required"
        : overviewError.status === 403
          ? "Access restricted"
          : "Unable to load institutional overview";

    return (
      <div className={wrapperClasses}>
        <ErrorBanner
          title={errorTitle}
          message={overviewError.message}
          onRetry={() => void handleRefreshAll()}
          retrying={refreshing}
        />
        {overviewError.status === 401 && (
          <div>
            <Link
              href="/login"
              className="inline-flex items-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
            >
              <span>Sign In to Continue</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
    );
  }

  if (!overview) {
    return null;
  }

  const isEmptyWorkspace =
    overview.isEmptyWorkspace === true ||
    (!submissionsLoading &&
      submissionsTotal === 0 &&
      submissions.length === 0 &&
      overview.frameworkReadiness.every(
        (fw) => (fw.verifiedCount ?? 0) === 0 && fw.scorePct === 0,
      ));

  return (
    <div className={wrapperClasses}>
      {overviewError && (
        <ErrorBanner
          title="Refresh failed"
          message={overviewError.message}
          onRetry={() => void handleRefreshAll()}
          retrying={refreshing}
        />
      )}

      <Card className="px-5 py-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="font-semibold text-[#0F172A]">
              {overview.institutionName}
            </span>
            <span className="inline-flex items-center rounded-full border border-[#154CB3]/20 bg-[#011F7B]/6 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums">
              {overview.reportingCycle}
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium text-[#011F7B]">
              <span
                className="h-2 w-2 rounded-full bg-[#10B981]"
                aria-hidden="true"
              />
              {overview.dataLayerStatus}
            </span>
            <span aria-hidden="true" className="hidden sm:inline text-[#E2E8F0]">
              |
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#64748B]">
              <Clock className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
              Last synced {formatUpdatedTimestamp(overview.lastUpdated)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshAll()}
              disabled={refreshing}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>{refreshing ? "Refreshing..." : "Refresh data"}</span>
            </button>

            <Link
              href="/dashboard/report-factory"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3]"
            >
              <FileCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Report Factory</span>
            </Link>

            <Link
              href="/dashboard/accreditation-quality"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFBA09] px-3 py-1.5 text-xs font-bold text-[#0F172A] transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#011F7B]"
            >
              <span>Review Open Gaps</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </Card>

      <KpiSummaryStrip kpis={overview.kpis} />

      {isEmptyWorkspace ? (
        <EmptyState
          title="No verified institutional metrics yet"
          description="Your institutional workspace is connected and ready. Record your first metric in the Data Submission workspace below to generate live framework readiness scores and confidence breakdowns."
          icon={Database}
          actionLabel="Jump to Data Submission"
          onAction={() => scrollToSubmissions()}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7">
            <FrameworkReadinessCard
              items={overview.frameworkReadiness}
              submissions={submissions}
              selectedFramework={selectedFramework}
              onSelectFramework={setSelectedFramework}
              onFilterSubmissions={(fw) => scrollToSubmissions(fw)}
              className="h-full"
            />
          </div>

          <div className="lg:col-span-5">
            <DataConfidenceMixCard
              segments={overview.dataConfidenceMix}
              className="h-full"
            />
          </div>
        </div>
      )}

      {overview.keyObservations.length > 0 && (
        <KeyObservationsCard observations={overview.keyObservations} />
      )}

      <div ref={submissionSectionRef}>
        <DataSubmissionPanel
          submissions={submissions}
          total={submissionsTotal}
          loading={submissionsLoading}
          error={submissionsError}
          permissions={permissions}
          frameworkFilter={submissionFilter.framework}
          onFrameworkFilterChange={(fw) =>
            handleSubmissionFilterChange({
              ...submissionFilter,
              framework: fw,
            })
          }
          onFilterChange={handleSubmissionFilterChange}
          onRefresh={handleRefreshAll}
          onDataChanged={handleRefreshAll}
        />
      </div>
    </div>
  );
}

export default InstitutionalOverviewView;
