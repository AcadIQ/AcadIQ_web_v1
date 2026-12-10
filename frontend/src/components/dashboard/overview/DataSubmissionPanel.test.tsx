import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DataSubmissionPanel } from "@/components/dashboard/overview/DataSubmissionPanel";
import {
  SUBMISSIONS_STORAGE_KEY,
  createSubmission,
  getSubmissions,
} from "@/lib/api/submissions";

describe("DataSubmissionPanel & submissions API", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    window.localStorage.clear();
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("renders local preview records and allows submitting new institutional data live", async () => {
    render(<DataSubmissionPanel />);

    const list = await screen.findByRole("list", {
      name: "Submitted institutional data records",
    });
    expect(within(list).getByText("NAAC-2.4.2")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Framework"), {
      target: { value: "NIRF" },
    });
    fireEvent.change(screen.getByLabelText("Element Code"), {
      target: { value: "NIRF-GPHD-01" },
    });
    fireEvent.change(screen.getByLabelText("Metric Label"), {
      target: { value: "Doctoral Graduates Awarded" },
    });
    fireEvent.change(screen.getByLabelText("Value"), {
      target: { value: "138" },
    });
    fireEvent.change(screen.getByLabelText("Unit"), {
      target: { value: "graduates" },
    });
    fireEvent.change(screen.getByLabelText("Reporting Period"), {
      target: { value: "AY 2025-26" },
    });
    fireEvent.change(screen.getByLabelText("Evidence Note"), {
      target: { value: "Controller of Examinations convocation list PDF" },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Submit Institutional Data" }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        'Submitted "Doctoral Graduates Awarded" (NIRF-GPHD-01) for validation.',
      );
    });

    const updatedList = screen.getByRole("list", {
      name: "Submitted institutional data records",
    });
    expect(within(updatedList).getByText("NIRF-GPHD-01")).toBeInTheDocument();
    expect(
      within(updatedList).getByText("Doctoral Graduates Awarded"),
    ).toBeInTheDocument();
    expect(window.localStorage.getItem(SUBMISSIONS_STORAGE_KEY)).toContain(
      "NIRF-GPHD-01",
    );
  });

  it("calls GET and POST /api/v1/submissions with Bearer JWT and cache: no-store", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            items: [
              {
                id: "sub-api-1",
                framework_code: "NAAC",
                element_code: "NAAC-3.4.4",
                metric_label: "UGC CARE Publications",
                metric_value: "640",
                unit: "papers",
                reporting_period: "AY 2025-26",
                evidence_note: "Research cell DOI dump",
                status: "verified",
                created_at: "2026-04-08T10:00:00Z",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "sub-api-2",
            framework_code: "NIRF",
            element_code: "NIRF-IPR-02",
            metric_label: "Granted Patents",
            metric_value: "24",
            unit: "patents",
            reporting_period: "AY 2025-26",
            evidence_note: "Patent office gazette PDF",
            status: "pending_validation",
            created_at: "2026-04-08T10:05:00Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      );

    const fetched = await getSubmissions("jwt-contributor");
    expect(fetched.mode).toBe("live");
    expect(fetched.items).toHaveLength(1);
    expect(fetched.items[0].elementCode).toBe("NAAC-3.4.4");
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/submissions",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        headers: expect.objectContaining({
          Authorization: "Bearer jwt-contributor",
        }),
      }),
    );

    const created = await createSubmission(
      {
        framework: "NIRF",
        elementCode: "NIRF-IPR-02",
        metricLabel: "Granted Patents",
        value: "24",
        unit: "patents",
        reportingPeriod: "AY 2025-26",
        evidenceNote: "Patent office gazette PDF",
      },
      "jwt-contributor",
    );
    expect(created.ok).toBe(true);
    expect(created.mode).toBe("live");
    expect(created.item?.elementCode).toBe("NIRF-IPR-02");
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/submissions",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        headers: expect.objectContaining({
          Authorization: "Bearer jwt-contributor",
          "Content-Type": "application/json",
        }),
      }),
    );
  });
});
