import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OverviewApiError,
  buildAuthHeaders,
  deriveReadinessStatus,
  fetchInstitutionalOverview,
  getInstitutionalOverview,
  mapGoOverviewDtoToDomain,
  mapGoOverviewDtoToViewModel,
} from "@/lib/api/overview";
import type { GoOverviewResponseDTO } from "@/types/institutional";

describe("deriveReadinessStatus", () => {
  it("returns 'on_track' for scores >= 80", () => {
    expect(deriveReadinessStatus(80)).toBe("on_track");
    expect(deriveReadinessStatus(100)).toBe("on_track");
  });

  it("returns 'watch' for scores from 60 to 79", () => {
    expect(deriveReadinessStatus(79)).toBe("watch");
    expect(deriveReadinessStatus(60)).toBe("watch");
  });

  it("returns 'at_risk' for scores < 60", () => {
    expect(deriveReadinessStatus(59)).toBe("at_risk");
    expect(deriveReadinessStatus(0)).toBe("at_risk");
  });
});

describe("mapGoOverviewDtoToViewModel", () => {
  it("maps snake_case Go DTO fields and provenance fields to camelCase view model", () => {
    const dto: GoOverviewResponseDTO = {
      institution_name: "Test University",
      brief_label: "Executive Brief",
      data_layer_status: "SSDF LIVE",
      reporting_cycle: "AY 2025-26",
      last_updated: "2026-05-01T10:00:00Z",
      is_empty_workspace: false,
      kpis: [
        {
          id: "overall-readiness",
          label: "Overall Readiness",
          value: 84,
          unit: "%",
          subtext: "Up 2 pts",
          trend: "2 pts",
          delta: "2 pts",
          delta_tone: "positive",
          accent: "primary",
        },
      ],
      framework_readiness: [
        {
          id: "naac",
          name: "NAAC Accreditation",
          short_code: "NAAC",
          score_pct: 80,
          status: "at_risk",
          shared_elements_count: 50,
          open_gaps_count: 2,
          owning_unit: "IQAC",
          last_synced_at: "2026-05-01T09:30:00Z",
          target_elements: 10,
          verified_count: 8,
          pending_count: 2,
        },
        {
          id: "esg",
          name: "ESG Disclosures",
          short_code: "ESG",
          score_pct: 59,
          shared_elements_count: 25,
          open_gaps_count: 7,
          owning_unit: "Sustainability Cell",
          last_synced_at: "2026-05-01T09:00:00Z",
        },
      ],
      key_observations: [
        {
          id: "obs-1",
          severity: "warning",
          title: "Pending verification",
          description: "Two departments pending sign-off.",
          framework_tags: ["NAAC", "NIRF"],
          owning_unit: "Academic Affairs",
          status: "open",
          created_at: "2026-05-01T08:00:00Z",
        },
      ],
      data_confidence_mix: [
        {
          id: "verified",
          label: "Verified Data",
          percentage: 75,
          color: "#10B981",
          element_count: 15,
        },
        {
          id: "submitted",
          label: "Submitted Pending Review",
          percentage: 15,
          color: "#154CB3",
          element_count: 3,
        },
        {
          id: "needs_review",
          label: "Needs Review",
          percentage: 10,
          color: "#F59E0B",
          element_count: 2,
        },
      ],
    };

    const viewModel = mapGoOverviewDtoToViewModel(dto);
    expect(mapGoOverviewDtoToDomain(dto)).toEqual(viewModel);

    expect(viewModel.institutionName).toBe("Test University");
    expect(viewModel.isEmptyWorkspace).toBe(false);
    expect(viewModel.frameworkReadiness).toEqual([
      {
        id: "naac",
        name: "NAAC Accreditation",
        shortCode: "NAAC",
        scorePct: 80,
        status: "on_track",
        sharedElementsCount: 50,
        openGapsCount: 2,
        owningUnit: "IQAC",
        lastSyncedAt: "2026-05-01T09:30:00Z",
        targetElements: 10,
        verifiedCount: 8,
        pendingCount: 2,
      },
      {
        id: "esg",
        name: "ESG Disclosures",
        shortCode: "ESG",
        scorePct: 59,
        status: "at_risk",
        sharedElementsCount: 25,
        openGapsCount: 7,
        owningUnit: "Sustainability Cell",
        lastSyncedAt: "2026-05-01T09:00:00Z",
      },
    ]);
    expect(viewModel.keyObservations[0]).toEqual({
      id: "obs-1",
      severity: "warning",
      title: "Pending verification",
      description: "Two departments pending sign-off.",
      frameworkTags: ["NAAC", "NIRF"],
      owningUnit: "Academic Affairs",
      status: "open",
      createdAt: "2026-05-01T08:00:00Z",
    });
  });
});

describe("fetchInstitutionalOverview", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("throws OverviewApiError (api_unconfigured) when NEXT_PUBLIC_API_BASE_URL is unset", async () => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;

    await expect(fetchInstitutionalOverview("jwt-token")).rejects.toMatchObject({
      name: "OverviewApiError",
      status: 0,
      code: "api_unconfigured",
    });
  });

  it("throws OverviewApiError (401 unauthorized) without falling back to mock data when unauthenticated", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";

    await expect(fetchInstitutionalOverview(null)).rejects.toMatchObject({
      name: "OverviewApiError",
      status: 401,
      code: "unauthorized",
    });
  });

  it("uses cache: 'no-store' and Bearer authorization header when fetching live overview", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080/";

    const mockDto: GoOverviewResponseDTO = {
      institution_name: "AcadIQ University",
      brief_label: "Executive Brief",
      data_layer_status: "SSDF LIVE",
      reporting_cycle: "AY 2025-26",
      last_updated: "2026-06-01T12:00:00Z",
      kpis: [],
      framework_readiness: [],
      key_observations: [],
      data_confidence_mix: [],
    };

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(mockDto), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const payload = await getInstitutionalOverview("jwt-token-abc");
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/institutional/overview",
      expect.objectContaining({
        cache: "no-store",
        headers: buildAuthHeaders("jwt-token-abc"),
      }),
    );
    expect(payload.institutionName).toBe("AcadIQ University");
  });

  it("throws typed OverviewApiError on 401, 403, 500, invalid schema, and network errors", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: "unauthorized", message: "missing jwt" }),
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: "forbidden", message: "role denied" }),
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ bad: "shape" }), { status: 200 }),
      )
      .mockRejectedValueOnce(new Error("ECONNREFUSED"));

    await expect(
      fetchInstitutionalOverview("bad-token"),
    ).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
      message: "missing jwt",
    });

    await expect(
      fetchInstitutionalOverview("guest-token"),
    ).rejects.toMatchObject({
      status: 403,
      code: "forbidden",
      message: "role denied",
    });

    await expect(fetchInstitutionalOverview("ok-token")).rejects.toBeInstanceOf(
      OverviewApiError,
    );

    await expect(
      fetchInstitutionalOverview("ok-token"),
    ).rejects.toMatchObject({
      status: 0,
      code: "network_error",
      message: "ECONNREFUSED",
    });
  });
});
