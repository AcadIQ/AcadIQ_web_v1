import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SubmissionsApiError,
  createSubmission,
  listSubmissions,
  updateSubmissionStatus,
} from "@/lib/api/submissions";

describe("submissions API client", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("throws SubmissionsApiError when unconfigured or unauthenticated", async () => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    await expect(listSubmissions({}, "jwt")).rejects.toMatchObject({
      name: "SubmissionsApiError",
      code: "api_unconfigured",
    });

    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    await expect(listSubmissions({}, null)).rejects.toMatchObject({
      name: "SubmissionsApiError",
      status: 401,
      code: "unauthorized",
    });
  });

  it("calls GET /api/v1/submissions with filter query params and returns { submissions, total, next_cursor }", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          submissions: [
            {
              id: "sub-1",
              submitted_by: "user-1",
              submitted_by_name: "IQAC Owner",
              framework_code: "NAAC",
              element_code: "2.4.2",
              metric_label: "PhD Faculty Percentage",
              metric_value: "78.4",
              unit: "%",
              reporting_period: "2025-26",
              evidence_note: "HRMS verified",
              status: "verified",
              verified_by: "user-2",
              verified_by_name: "Reviewer Lead",
              created_at: "2026-05-01T08:30:00Z",
            },
          ],
          total: 12,
          next_cursor: "2026-05-01T08:30:00Z|sub-1",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const res = await listSubmissions(
      { framework: "NAAC", status: "verified", q: "PhD", limit: 25 },
      "jwt-token",
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/submissions?framework=NAAC&status=verified&q=PhD&limit=25",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        headers: expect.objectContaining({
          Authorization: "Bearer jwt-token",
        }),
      }),
    );
    expect(res.total).toBe(12);
    expect(res.next_cursor).toBe("2026-05-01T08:30:00Z|sub-1");
    expect(res.submissions).toHaveLength(1);
    expect(res.submissions[0].verified_by_name).toBe("Reviewer Lead");
  });

  it("supports creating draft and submitted records via POST /api/v1/submissions", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: "sub-draft-1",
          submitted_by: "user-1",
          submitted_by_name: "Owner",
          framework_code: "ESG",
          element_code: "7.1.2",
          metric_label: "Solar Generation",
          metric_value: "1420",
          unit: "MWh",
          reporting_period: "2025-26",
          evidence_note: "Pending utility invoice",
          status: "draft",
          created_at: "2026-05-01T09:00:00Z",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      ),
    );

    const created = await createSubmission(
      {
        framework_code: "ESG",
        element_code: "7.1.2",
        metric_label: "Solar Generation",
        metric_value: "1420",
        unit: "MWh",
        reporting_period: "2025-26",
        evidence_note: "Pending utility invoice",
        status: "draft",
      },
      "jwt-owner",
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/submissions",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        body: expect.stringContaining('"status":"draft"'),
      }),
    );
    expect(created.status).toBe("draft");
    expect(created.element_code).toBe("7.1.2");
  });

  it("calls PATCH /api/v1/submissions/{id}/status and surfaces 403 4-eyes errors", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "sub-1",
            submitted_by: "user-1",
            submitted_by_name: "Owner",
            framework_code: "NAAC",
            element_code: "2.4.2",
            metric_label: "PhD Faculty",
            metric_value: "78",
            unit: "%",
            reporting_period: "2025-26",
            evidence_note: "HRMS",
            status: "needs_review",
            review_note: "Attach signed registrar extract",
            created_at: "2026-05-01T09:00:00Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "forbidden",
            message: "cannot self-verify own submission",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      );

    const flagged = await updateSubmissionStatus(
      "sub-1",
      { status: "needs_review", review_note: "Attach signed registrar extract" },
      "jwt-reviewer",
    );

    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/submissions/sub-1/status",
      expect.objectContaining({
        method: "PATCH",
        cache: "no-store",
      }),
    );
    expect(flagged.status).toBe("needs_review");
    expect(flagged.review_note).toBe("Attach signed registrar extract");

    await expect(
      updateSubmissionStatus("sub-1", { status: "verified" }, "jwt-reviewer"),
    ).rejects.toThrowError(SubmissionsApiError);
  });
});
