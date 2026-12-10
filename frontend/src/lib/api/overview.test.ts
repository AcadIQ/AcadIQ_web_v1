import { afterEach, describe, expect, it, vi } from "vitest";
import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";
import {
  buildAuthHeaders,
  deriveReadinessStatus,
  fetchOverviewFromApi,
  getInstitutionalOverview,
  mapGoOverviewDtoToDomain,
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

describe("mapGoOverviewDtoToDomain", () => {
  it("maps snake_case Go DTO fields to camelCase domain payload and derives readiness status", () => {
    const dto: GoOverviewResponseDTO = {
      institution_name: "Test University",
      brief_label: "Executive Brief",
      data_layer_status: "Live Data Layer",
      reporting_cycle: "AY 2025-26 · Q4",
      last_updated: "2026-05-01T10:00:00Z",
      kpis: [
        {
          id: "readiness",
          label: "Overall Readiness",
          value: 84,
          unit: "/ 100",
          subtext: "Up 2 pts",
          trend: "▲ 2 pts",
          delta: "▲ 2 pts",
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
        },
      ],
      data_confidence_mix: [
        {
          id: "verified",
          label: "Verified",
          percentage: 75,
          color: "#011F7B",
          element_count: 150,
        },
        {
          id: "needs_review",
          label: "Needs review",
          percentage: 15,
          color: "#FFBA09",
          element_count: 30,
        },
        {
          id: "unverified",
          label: "Unverified",
          percentage: 10,
          color: "#64748B",
          element_count: 20,
        },
      ],
    };

    const domain = mapGoOverviewDtoToDomain(dto);

    expect(domain.institutionName).toBe("Test University");
    expect(domain.briefLabel).toBe("Executive Brief");
    expect(domain.dataLayerStatus).toBe("Live Data Layer");
    expect(domain.reportingCycle).toBe("AY 2025-26 · Q4");
    expect(domain.lastUpdated).toBe("2026-05-01T10:00:00Z");

    expect(domain.kpis).toEqual([
      {
        id: "readiness",
        label: "Overall Readiness",
        value: 84,
        unit: "/ 100",
        subtext: "Up 2 pts",
        trend: "▲ 2 pts",
        delta: "▲ 2 pts",
        deltaTone: "positive",
        accent: "primary",
      },
    ]);

    expect(domain.frameworkReadiness).toEqual([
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

    expect(domain.keyObservations).toEqual([
      {
        id: "obs-1",
        severity: "warning",
        title: "Pending verification",
        description: "Two departments pending sign-off.",
        frameworkTags: ["NAAC", "NIRF"],
        owningUnit: "Academic Affairs",
      },
    ]);

    expect(domain.dataConfidenceMix).toEqual([
      {
        id: "verified",
        label: "Verified",
        percentage: 75,
        color: "#011F7B",
        elementCount: 150,
      },
      {
        id: "needs_review",
        label: "Needs review",
        percentage: 15,
        color: "#FFBA09",
        elementCount: 30,
      },
      {
        id: "unverified",
        label: "Unverified",
        percentage: 10,
        color: "#64748B",
        elementCount: 20,
      },
    ]);
  });
});

describe("getInstitutionalOverview", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("falls back to OVERVIEW_MOCK_DATA when NEXT_PUBLIC_API_BASE_URL is not configured", async () => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    const result = await getInstitutionalOverview();
    expect(result).toEqual(OVERVIEW_MOCK_DATA);

    const detailed = await fetchOverviewFromApi();
    expect(detailed.apiStatus).toBe("mock_offline");
    expect(detailed.data).toEqual(OVERVIEW_MOCK_DATA);
  });

  it("uses cache: 'no-store' and Bearer authorization header when fetching live overview", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080/";

    const mockDto: GoOverviewResponseDTO = {
      institution_name: "Live Tenant University",
      brief_label: "Tenant Brief",
      data_layer_status: "Live Data Layer",
      reporting_cycle: "AY 2026-27 · Q1",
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

    const result = await fetchOverviewFromApi("jwt-token-abc");
    expect(fetchSpy).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/institutional/overview",
      expect.objectContaining({
        cache: "no-store",
        headers: buildAuthHeaders("jwt-token-abc"),
      }),
    );
    expect(result.apiStatus).toBe("live");
    expect(result.data.institutionName).toBe("Live Tenant University");
  });

  it("surfaces unauthorized (401) and forbidden (403) status while returning safe fallback", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "missing jwt" }), { status: 401 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
      );

    const unauth = await fetchOverviewFromApi("bad-token");
    expect(unauth.apiStatus).toBe("unauthorized");
    expect(unauth.statusCode).toBe(401);
    expect(unauth.data).toEqual(OVERVIEW_MOCK_DATA);

    const forbidden = await fetchOverviewFromApi("guest-token");
    expect(forbidden.apiStatus).toBe("forbidden");
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.data).toEqual(OVERVIEW_MOCK_DATA);
  });
});
