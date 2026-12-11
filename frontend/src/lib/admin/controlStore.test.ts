import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import {
  CONTROL_STORAGE_KEY,
  clearControlStateOnAuthChange,
  clearStoredControlState,
  createDefaultControlState,
  fetchControlStateFromApi,
  hydrateControlStateFromApi,
  normalizeConfidenceMix,
  readStoredControlState,
  recomputeDerivedKpis,
  resetControlCache,
  saveControlStateToApi,
  useAcadIQControlState,
  writeStoredControlState,
} from "@/lib/admin/controlStore";
import * as supabaseClient from "@/lib/supabase/client";

describe("controlStore", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    window.localStorage.clear();
    resetControlCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("builds a complete default state with 15 modules, 5 gates, 7 connectors, and 8 domain owners", () => {
    const defaults = createDefaultControlState();

    expect(defaults.modules).toHaveLength(15);
    expect(defaults.modules[0].status).toBe("live");
    expect(defaults.validationGates).toHaveLength(5);
    expect(defaults.connectors).toHaveLength(7);
    expect(defaults.domainOwners).toHaveLength(8);
  });

  it("normalizes confidence mix segment percentages to sum to 100%", () => {
    const defaults = createDefaultControlState();
    const updated = defaults.overview.dataConfidenceMix.map((seg) =>
      seg.id === "verified" ? { ...seg, elementCount: 300 } : seg,
    );

    const normalized = normalizeConfidenceMix(updated);
    const total = normalized.reduce((sum, s) => sum + s.percentage, 0);
    expect(total).toBe(100);
    expect(normalized.find((s) => s.id === "verified")?.percentage).toBeGreaterThan(80);
  });

  it("recomputes derived KPIs from framework scores, gaps, and verified confidence", () => {
    const defaults = createDefaultControlState();
    const overview = {
      ...defaults.overview,
      frameworkReadiness: defaults.overview.frameworkReadiness.map((fw) => ({
        ...fw,
        scorePct: 90,
        openGapsCount: 2,
      })),
    };

    const kpis = recomputeDerivedKpis(overview);
    expect(kpis.find((k) => k.id === "overall-readiness")?.value).toBe(90);
    expect(kpis.find((k) => k.id === "open-gaps")?.value).toBe(10);
    expect(kpis.find((k) => k.id === "data-confidence")?.value).toBe("71%");
  });

  it("persists, reads, and clears control state in localStorage", () => {
    const defaults = createDefaultControlState();
    defaults.overview.reportingCycle = "AY 2026–27 · Q1";

    writeStoredControlState(defaults);
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).not.toBeNull();

    const loaded = readStoredControlState();
    expect(loaded?.overview.reportingCycle).toBe("AY 2026–27 · Q1");

    clearStoredControlState();
    expect(readStoredControlState()).toBeNull();
  });

  it("hydrates and saves control state against Go API with Bearer token and no-store cache", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const defaults = createDefaultControlState();
    defaults.overview.institutionName = "Remote Tenant College";

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify(defaults), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "admin role required" }), {
          status: 403,
        }),
      );

    const fetched = await fetchControlStateFromApi("jwt-xyz");
    expect(fetched.ok).toBe(true);
    expect(fetched.state?.overview.institutionName).toBe("Remote Tenant College");
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/admin/control-state",
      expect.objectContaining({
        method: "GET",
        cache: "no-store",
        headers: expect.objectContaining({
          Authorization: "Bearer jwt-xyz",
        }),
      }),
    );

    const saved = await saveControlStateToApi(defaults, "jwt-xyz");
    expect(saved.ok).toBe(false);
    expect(saved.status).toBe(403);
    expect(saved.error).toBe("admin role required");
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/admin/control-state",
      expect.objectContaining({
        method: "PUT",
        cache: "no-store",
      }),
    );
  });

  it("does not latch hydration when initial mount has no token, and re-hydrates once a token becomes available", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const remoteState = createDefaultControlState();
    remoteState.overview.institutionName = "Post-Login Institution";

    const tokenSpy = vi
      .spyOn(supabaseClient, "getSupabaseAccessToken")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("jwt-after-login");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(remoteState), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const { result, unmount } = renderHook(() => useAcadIQControlState());
    await waitFor(() => {
      expect(tokenSpy).toHaveBeenCalledTimes(1);
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    await hydrateControlStateFromApi();

    await waitFor(() => {
      expect(result.current.state.overview.institutionName).toBe(
        "Post-Login Institution",
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("clearControlStateOnAuthChange clears localStorage, resets in-memory snapshot, and allows subsequent re-hydration", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    const tenantAState = createDefaultControlState();
    tenantAState.overview.institutionName = "Tenant A";
    writeStoredControlState(tenantAState, false);

    const { result, unmount } = renderHook(() => useAcadIQControlState());
    expect(readStoredControlState()?.overview.institutionName).toBe("Tenant A");

    clearControlStateOnAuthChange();

    await waitFor(() => {
      expect(result.current.hasPersistedOverrides).toBe(false);
    });
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).toBeNull();
    expect(result.current.state.overview.institutionName).not.toBe("Tenant A");

    const tenantBState = createDefaultControlState();
    tenantBState.overview.institutionName = "Tenant B";
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValueOnce(
      "jwt-tenant-b",
    );
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(tenantBState), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await hydrateControlStateFromApi();
    await waitFor(() => {
      expect(result.current.state.overview.institutionName).toBe("Tenant B");
    });
    unmount();
  });
});
