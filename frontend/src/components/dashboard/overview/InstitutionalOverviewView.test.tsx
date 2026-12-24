import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InstitutionalOverviewView } from "@/components/dashboard/overview/InstitutionalOverviewView";
import { KeyObservationsCard } from "@/components/dashboard/overview/KeyObservationsCard";
import * as authApi from "@/lib/api/auth";
import * as overviewApi from "@/lib/api/overview";
import * as submissionsApi from "@/lib/api/submissions";
import * as supabaseClient from "@/lib/supabase/client";
import type {
  InstitutionalOverviewPayload,
  SubmissionRecord,
} from "@/types/institutional";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const SAMPLE_OVERVIEW: InstitutionalOverviewPayload = {
  institutionName: "AcadIQ University",
  briefLabel: "Executive Brief",
  dataLayerStatus: "SSDF LIVE",
  reportingCycle: "AY 2025-26",
  lastUpdated: "2026-05-01T10:00:00Z",
  isEmptyWorkspace: false,
  kpis: [
    {
      id: "overall-readiness",
      label: "Overall Readiness",
      value: 82,
      unit: "%",
      subtext: "Across 5 active frameworks",
      accent: "primary",
    },
    {
      id: "verified-records",
      label: "Verified Records",
      value: 18,
      subtext: "24 total submissions",
      accent: "blue",
    },
    {
      id: "pending-review",
      label: "Pending Review",
      value: 4,
      subtext: "Awaiting reviewer sign-off",
      accent: "gold",
    },
    {
      id: "open-observations",
      label: "Open Observations",
      value: 3,
      subtext: "1 critical signal",
      accent: "gold",
    },
  ],
  frameworkReadiness: [
    {
      id: "naac",
      name: "NAAC Accreditation",
      shortCode: "NAAC",
      scorePct: 85,
      status: "on_track",
      sharedElementsCount: 20,
      openGapsCount: 3,
      owningUnit: "IQAC Secretariat",
      lastSyncedAt: "2026-05-01T09:45:00Z",
      targetElements: 20,
      verifiedCount: 17,
      pendingCount: 2,
    },
    {
      id: "esg",
      name: "ESG Disclosures",
      shortCode: "ESG",
      scorePct: 64,
      status: "watch",
      sharedElementsCount: 10,
      openGapsCount: 4,
      owningUnit: "Sustainability Cell",
      lastSyncedAt: "2026-05-01T08:30:00Z",
      targetElements: 10,
      verifiedCount: 6,
      pendingCount: 1,
    },
  ],
  keyObservations: [
    {
      id: "obs-crit",
      severity: "critical",
      status: "open",
      title: "Research grant evidence missing in Criterion 3",
      description: "Three extramural sanction PDFs are awaiting upload.",
      frameworkTags: ["NAAC"],
      owningUnit: "Research Office",
    },
    {
      id: "obs-warn",
      severity: "warning",
      status: "acknowledged",
      title: "Solar metering telemetry pending Q3 sign-off",
      description: "Monthly utility bill verification is incomplete.",
      frameworkTags: ["ESG"],
      owningUnit: "Sustainability Cell",
    },
    {
      id: "obs-info",
      severity: "positive",
      rawSeverity: "info",
      status: "open",
      title: "AY 2025-26 HRMS faculty sync completed",
      description: "All permanent faculty PhD credentials synchronized.",
      frameworkTags: ["NAAC", "NIRF"],
      owningUnit: "HR & IQAC",
    },
  ],
  dataConfidenceMix: [
    {
      id: "verified",
      label: "Verified Data",
      percentage: 75,
      color: "#10B981",
      elementCount: 18,
    },
    {
      id: "needs_review",
      rawId: "submitted",
      label: "Submitted Pending Review",
      percentage: 12.5,
      color: "#154CB3",
      elementCount: 3,
    },
    {
      id: "needs_review",
      label: "Needs Review",
      percentage: 8.3,
      color: "#F59E0B",
      elementCount: 2,
    },
    {
      id: "unverified",
      rawId: "draft",
      label: "Draft / Unsubmitted",
      percentage: 4.2,
      color: "#64748B",
      elementCount: 1,
    },
  ],
};

const SAMPLE_SUBMISSIONS: SubmissionRecord[] = [
  {
    id: "sub-1",
    submitted_by: "user-owner",
    submitted_by_name: "IQAC Owner",
    framework_code: "NAAC",
    element_code: "2.4.2",
    metric_label: "PhD Faculty Ratio",
    metric_value: "78.4",
    unit: "%",
    reporting_period: "2025-26",
    evidence_note: "HRMS verified roster",
    status: "verified",
    created_at: "2026-05-01T08:00:00Z",
  },
  {
    id: "sub-2",
    submitted_by: "user-owner",
    submitted_by_name: "Sustainability Lead",
    framework_code: "ESG",
    element_code: "7.1.2",
    metric_label: "Solar Generation",
    metric_value: "1420",
    unit: "MWh",
    reporting_period: "2025-26",
    evidence_note: "Smart meter export",
    status: "submitted",
    created_at: "2026-05-01T09:00:00Z",
  },
];

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

describe("InstitutionalOverviewView", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-live-token",
    );
    vi.spyOn(authApi, "fetchAuthMe").mockResolvedValue({
      ok: true,
      status: 200,
      data: {
        user_id: "user-reviewer",
        institution_name: "AcadIQ University",
        full_name: "Reviewer Lead",
        email: "reviewer@acadiq.edu",
        role: "reviewer",
        is_admin: false,
        active: true,
        must_change_password: false,
        permissions: [
          { action: "read", resource: "record" },
          { action: "write", resource: "record" },
          { action: "verify", resource: "record" },
        ],
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renders accessible SkeletonCard loading states before live API resolves", () => {
    vi.spyOn(overviewApi, "fetchInstitutionalOverview").mockImplementation(
      () => new Promise(() => {}),
    );
    vi.spyOn(submissionsApi, "listSubmissions").mockImplementation(
      () => new Promise(() => {}),
    );

    render(<InstitutionalOverviewView />);

    expect(
      screen.getByRole("status", {
        name: "Loading institutional overview header",
      }),
    ).toHaveAttribute("aria-busy", "true");
    expect(
      screen.getByRole("status", { name: "Loading framework readiness" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading data confidence mix" }),
    ).toBeInTheDocument();
  });

  it("renders ErrorBanner with Retry and recovers when API succeeds on retry", async () => {
    const fetchOverviewSpy = vi
      .spyOn(overviewApi, "fetchInstitutionalOverview")
      .mockRejectedValueOnce(
        new overviewApi.OverviewApiError("Database temporarily unavailable", {
          status: 503,
          code: "service_unavailable",
        }),
      )
      .mockResolvedValueOnce({ data: SAMPLE_OVERVIEW, statusCode: 200 });

    vi.spyOn(submissionsApi, "listSubmissions").mockResolvedValue({
      submissions: SAMPLE_SUBMISSIONS,
      total: 2,
    });

    render(<InstitutionalOverviewView />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to load institutional overview");
    expect(alert).toHaveTextContent("Database temporarily unavailable");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => {
      expect(screen.getByText("Overall Readiness")).toBeInTheDocument();
    });
    expect(fetchOverviewSpy).toHaveBeenCalledTimes(2);
  });

  it("renders EmptyState when workspace has zero verified data and supports jumping to Data Submission", async () => {
    const emptyOverview: InstitutionalOverviewPayload = {
      ...SAMPLE_OVERVIEW,
      isEmptyWorkspace: true,
      frameworkReadiness: [],
      keyObservations: [],
    };
    vi.spyOn(overviewApi, "fetchInstitutionalOverview").mockResolvedValue({
      data: emptyOverview,
      statusCode: 200,
    });
    vi.spyOn(submissionsApi, "listSubmissions").mockResolvedValue({
      submissions: [],
      total: 0,
    });

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    render(<InstitutionalOverviewView />);

    expect(
      await screen.findByRole("heading", {
        name: "No verified institutional metrics yet",
      }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Jump to Data Submission" }),
    );
    expect(scrollSpy).toHaveBeenCalled();
  });

  it("toggles between Recharts Chart and Data Table in FrameworkReadinessCard and DataConfidenceMixCard", async () => {
    vi.spyOn(overviewApi, "fetchInstitutionalOverview").mockResolvedValue({
      data: SAMPLE_OVERVIEW,
      statusCode: 200,
    });
    vi.spyOn(submissionsApi, "listSubmissions").mockResolvedValue({
      submissions: SAMPLE_SUBMISSIONS,
      total: 2,
    });

    render(<InstitutionalOverviewView />);

    expect(
      await screen.findByRole("img", {
        name: "Framework readiness score bar chart",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("img", {
        name: "Data confidence distribution donut chart",
      }),
    ).toBeInTheDocument();

    const readinessToggle = screen.getByRole("group", {
      name: "Framework readiness view mode",
    });
    fireEvent.click(within(readinessToggle).getByRole("button", { name: "Table" }));

    const readinessTable = screen.getByRole("table", {
      name: "Framework readiness data table",
    });
    expect(within(readinessTable).getByText("17 / 20")).toBeInTheDocument();
    expect(
      within(readinessTable).getByText("IQAC Secretariat"),
    ).toBeInTheDocument();

    const confidenceToggle = screen.getByRole("group", {
      name: "Data confidence mix view mode",
    });
    fireEvent.click(within(confidenceToggle).getByRole("button", { name: "Table" }));

    const confidenceTable = screen.getByRole("table", {
      name: "Data confidence mix data table",
    });
    expect(within(confidenceTable).getByText("Verified Data")).toBeInTheDocument();
    expect(within(confidenceTable).getByText("75%")).toBeInTheDocument();
  });

  it("opens framework drill-down showing verified/target provenance and filtered live submissions", async () => {
    vi.spyOn(overviewApi, "fetchInstitutionalOverview").mockResolvedValue({
      data: SAMPLE_OVERVIEW,
      statusCode: 200,
    });
    vi.spyOn(submissionsApi, "listSubmissions").mockResolvedValue({
      submissions: SAMPLE_SUBMISSIONS,
      total: 2,
    });

    render(<InstitutionalOverviewView />);

    const naacButton = await screen.findByRole("button", {
      name: /NAAC · NAAC Accreditation/i,
    });
    fireEvent.click(naacButton);

    const detailRegion = screen.getByRole("region", {
      name: "NAAC framework details",
    });
    expect(within(detailRegion).getByText("17 / 20")).toBeInTheDocument();
    expect(within(detailRegion).getByText("2.4.2")).toBeInTheDocument();
    expect(within(detailRegion).getByText("PhD Faculty Ratio")).toBeInTheDocument();
    expect(within(detailRegion).queryByText("7.1.2")).not.toBeInTheDocument();
  });

  it("filters observations in KeyObservationsCard and renders resolved empty state", () => {
    const { rerender } = render(
      <KeyObservationsCard observations={SAMPLE_OVERVIEW.keyObservations} />,
    );

    const filterGroup = screen.getByRole("group", {
      name: "Filter observations by severity",
    });
    fireEvent.click(within(filterGroup).getByRole("button", { name: "Critical" }));

    expect(
      screen.getByText("Research grant evidence missing in Criterion 3"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Solar metering telemetry pending Q3 sign-off"),
    ).not.toBeInTheDocument();

    fireEvent.click(within(filterGroup).getByRole("button", { name: "Info" }));
    expect(
      screen.getByText("AY 2025-26 HRMS faculty sync completed"),
    ).toBeInTheDocument();

    rerender(<KeyObservationsCard observations={[]} />);
    expect(
      screen.getByRole("heading", { name: "All institutional signals resolved" }),
    ).toBeInTheDocument();
  });

  it("refreshes overview and submissions when clicking Refresh data", async () => {
    const fetchSpy = vi
      .spyOn(overviewApi, "fetchInstitutionalOverview")
      .mockResolvedValue({ data: SAMPLE_OVERVIEW, statusCode: 200 });
    const listSpy = vi
      .spyOn(submissionsApi, "listSubmissions")
      .mockResolvedValue({ submissions: SAMPLE_SUBMISSIONS, total: 2 });

    render(<InstitutionalOverviewView />);

    const refreshBtn = await screen.findByRole("button", {
      name: "Refresh data",
    });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(listSpy).toHaveBeenCalledTimes(2);
    });
  });
});
