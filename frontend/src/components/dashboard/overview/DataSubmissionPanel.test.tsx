import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DataSubmissionPanel,
  buildSubmissionsCsv,
  sanitizeCsvCell,
} from "@/components/dashboard/overview/DataSubmissionPanel";
import * as submissionsApi from "@/lib/api/submissions";
import * as supabaseClient from "@/lib/supabase/client";
import type { SubmissionRecord } from "@/types/institutional";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

const BASE_RECORDS: SubmissionRecord[] = [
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
    status: "submitted",
    created_at: "2026-05-01T08:00:00Z",
  },
  {
    id: "sub-2",
    submitted_by: "user-other",
    submitted_by_name: "Sustainability Lead",
    framework_code: "ESG",
    element_code: "7.1.2",
    metric_label: "On-Site Solar Generation",
    metric_value: "1420",
    unit: "MWh",
    reporting_period: "2025-26",
    evidence_note: "Smart meter telemetry",
    status: "verified",
    verified_by: "user-reviewer",
    verified_by_name: "Reviewer Lead",
    created_at: "2026-05-01T09:00:00Z",
  },
];

describe("CSV formula-injection sanitization", () => {
  it("neutralizes leading =, +, -, @, tab, and CR characters before quoting", () => {
    expect(sanitizeCsvCell("=CMD('calc')")).toBe(`"'=CMD('calc')"`);
    expect(sanitizeCsvCell("+SUM(A1:A2)")).toBe(`"'+SUM(A1:A2)"`);
    expect(sanitizeCsvCell("-10+20")).toBe(`"'-10+20"`);
    expect(sanitizeCsvCell("@HYPERLINK")).toBe(`"'@HYPERLINK"`);
    expect(sanitizeCsvCell('Normal "quoted" text')).toBe(`"Normal ""quoted"" text"`);
  });

  it("serializes full submission rows with sanitized headers and cells", () => {
    const csv = buildSubmissionsCsv([
      {
        ...BASE_RECORDS[0],
        evidence_note: "=1+1",
      },
    ]);
    expect(csv).toContain(`"ID","Framework","Element Code"`);
    expect(csv).toContain(`"'=1+1"`);
  });
});

describe("DataSubmissionPanel", () => {
  beforeEach(() => {
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-token",
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders loading skeleton, error banner with retry, and empty state cleanly", async () => {
    const listSpy = vi
      .spyOn(submissionsApi, "listSubmissions")
      .mockRejectedValueOnce(
        new submissionsApi.SubmissionsApiError("Gateway timeout", {
          status: 504,
          code: "timeout",
        }),
      )
      .mockResolvedValueOnce({ submissions: [], total: 0 });

    render(<DataSubmissionPanel />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Unable to load institutional submissions");
    expect(alert).toHaveTextContent("Gateway timeout");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("heading", {
        name: "No matching institutional records",
      }),
    ).toBeInTheDocument();
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it("filters rows by search query, framework, and status, and triggers sanitized CSV export", async () => {
    const createObjectUrlSpy = vi.fn(() => "blob:mock-csv");
    const revokeObjectUrlSpy = vi.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectUrlSpy;
    URL.revokeObjectURL = revokeObjectUrlSpy;

    try {
      vi.spyOn(submissionsApi, "listSubmissions").mockResolvedValue({
        submissions: BASE_RECORDS,
        total: 2,
      });

      render(<DataSubmissionPanel />);

      const list = await screen.findByRole("list", {
        name: "Submitted institutional data records",
      });
      expect(within(list).getByText("2.4.2")).toBeInTheDocument();
      expect(within(list).getByText("7.1.2")).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText("Filter by framework"), {
        target: { value: "ESG" },
      });
      await waitFor(() => {
        expect(within(list).queryByText("2.4.2")).not.toBeInTheDocument();
        expect(within(list).getByText("7.1.2")).toBeInTheDocument();
      });

      fireEvent.change(screen.getByLabelText("Filter by framework"), {
        target: { value: "" },
      });
      fireEvent.change(screen.getByLabelText("Filter by status"), {
        target: { value: "submitted" },
      });
      await waitFor(() => {
        expect(within(list).getByText("2.4.2")).toBeInTheDocument();
        expect(within(list).queryByText("7.1.2")).not.toBeInTheDocument();
      });

      fireEvent.change(screen.getByLabelText("Filter by status"), {
        target: { value: "" },
      });
      fireEvent.change(screen.getByLabelText("Search submissions"), {
        target: { value: "Solar" },
      });
      await waitFor(() => {
        expect(within(list).getByText("7.1.2")).toBeInTheDocument();
        expect(within(list).queryByText("2.4.2")).not.toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:mock-csv");
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("supports Draft and Submit for Review creation via API and notifies onDataChanged", async () => {
    const onDataChanged = vi.fn();
    const createSpy = vi
      .spyOn(submissionsApi, "createSubmission")
      .mockResolvedValueOnce({
        id: "sub-draft",
        submitted_by: "user-1",
        submitted_by_name: "IQAC Owner",
        framework_code: "NIRF",
        element_code: "GPHD-01",
        metric_label: "Doctoral Graduates",
        metric_value: "138",
        unit: "graduates",
        reporting_period: "2025-26",
        evidence_note: "Convocation list",
        status: "draft",
        created_at: "2026-05-01T10:00:00Z",
      });

    render(
      <DataSubmissionPanel
        submissions={BASE_RECORDS}
        total={2}
        loading={false}
        onDataChanged={onDataChanged}
      />,
    );

    fireEvent.change(screen.getByLabelText("Framework"), {
      target: { value: "NIRF" },
    });
    fireEvent.change(screen.getByLabelText("Element Code"), {
      target: { value: "GPHD-01" },
    });
    fireEvent.change(screen.getByLabelText("Metric Label"), {
      target: { value: "Doctoral Graduates" },
    });
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "138" },
    });
    fireEvent.change(screen.getByLabelText("Unit"), {
      target: { value: "graduates" },
    });
    fireEvent.change(screen.getByLabelText("Evidence Note"), {
      target: { value: "Convocation list" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          framework_code: "NIRF",
          element_code: "GPHD-01",
          status: "draft",
        }),
        "jwt-token",
      );
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
  });

  it("supports Verify and Flag Needs Review actions and surfaces 403 4-eyes errors", async () => {
    const onDataChanged = vi.fn();
    const updateSpy = vi
      .spyOn(submissionsApi, "updateSubmissionStatus")
      .mockRejectedValueOnce(
        new submissionsApi.SubmissionsApiError(
          "cannot self-verify own submission",
          { status: 403, code: "forbidden" },
        ),
      )
      .mockResolvedValueOnce({
        ...BASE_RECORDS[0],
        status: "needs_review",
        review_note: "Attach signed certificate",
      });

    render(
      <DataSubmissionPanel
        submissions={[BASE_RECORDS[0]]}
        total={1}
        loading={false}
        permissions={{
          canWrite: true,
          canVerify: true,
          isAdmin: false,
          currentUserId: "user-owner",
        }}
        onDataChanged={onDataChanged}
      />,
    );

    expect(
      screen.getByText("4-eyes rule: peer review required"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Verify" }));

    const errorAlert = await screen.findByRole("alert");
    expect(errorAlert).toHaveTextContent(
      "Verification blocked (403): cannot self-verify own submission",
    );

    fireEvent.click(screen.getByRole("button", { name: "Flag Needs Review" }));
    fireEvent.change(screen.getByLabelText("Review note (required)"), {
      target: { value: "Attach signed certificate" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Flag" }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenNthCalledWith(
        2,
        "sub-1",
        { status: "needs_review", review_note: "Attach signed certificate" },
        "jwt-token",
      );
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    });
  });

  it("hides write and verify controls for read-only roles", () => {
    render(
      <DataSubmissionPanel
        submissions={BASE_RECORDS}
        total={2}
        loading={false}
        permissions={{
          canWrite: false,
          canVerify: false,
          isAdmin: false,
          currentUserId: "user-viewer",
        }}
      />,
    );

    expect(
      screen.getByText("Read-only submission access"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("form", { name: "Submit institutional data form" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Verify" }),
    ).not.toBeInTheDocument();
  });

  it("shows the reference code and keeps typed text when a submission is refused", async () => {
    vi.spyOn(submissionsApi, "createSubmission").mockRejectedValue(
      new submissionsApi.SubmissionsApiError("Not your item.", {
        status: 403,
        code: "forbidden",
        referenceCode: "req-5",
      }),
    );
    render(<DataSubmissionPanel submissions={[]} total={0} loading={false} />);
    for (const [label, value] of [
      ["Element Code", "2.4.2"],
      ["Metric Label", "PhD faculty"],
      ["Value", "78"],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Save Draft" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Not your item.");
    expect(alert).toHaveTextContent("Reference: req-5");
    expect(screen.getByLabelText("Value")).toHaveValue("78");
  });

  it("says which version was seen when verifying, and reloads if it changed", async () => {
    const onRefresh = vi.fn();
    const updateSpy = vi
      .spyOn(submissionsApi, "updateSubmissionStatus")
      .mockRejectedValue(
        new submissionsApi.SubmissionsApiError("The value changed.", {
          status: 409,
          code: "value_changed",
        }),
      );
    const seenAt = "2026-05-02T08:00:00.123456Z";
    const panel = (record: SubmissionRecord) => (
      <DataSubmissionPanel
        submissions={[record]}
        total={1}
        loading={false}
        onRefresh={onRefresh}
      />
    );
    const { rerender } = render(
      panel({ ...BASE_RECORDS[0], updated_at: seenAt }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The value changed.",
    );
    expect(updateSpy).toHaveBeenLastCalledWith(
      "sub-1",
      { status: "verified", seen_at: seenAt },
      "jwt-token",
    );
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));

    // Records never edited since creation fall back to created_at.
    rerender(panel({ ...BASE_RECORDS[0], updated_at: null }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Verify" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() =>
      expect(updateSpy).toHaveBeenLastCalledWith(
        "sub-1",
        { status: "verified", seen_at: "2026-05-01T08:00:00Z" },
        "jwt-token",
      ),
    );
  });
});
