import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, beforeEach, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import {
  CONTROL_STORAGE_KEY,
  DEFAULT_INSTITUTION_NAME,
  clearControlStateCache,
  clearControlStateOnAuthChange,
  clearStoredControlState,
  createDefaultControlState,
  fetchControlStateFromApi,
  getControlSyncState,
  hydrateControlStateFromApi,
  hydrateControlStateFromBackend,
  normalizeConfidenceMix,
  normalizeEsgPillars,
  normalizeNaacCriteria,
  normalizeNirfPillars,
  readStoredControlState,
  recomputeAccreditationKpis,
  recomputeDerivedKpis,
  recomputeEsgKpis,
  recomputeRankingKpis,
  resetControlCache,
  saveControlStateToApi,
  useAcadIQControlState,
  useControlState,
  writeStoredControlState,
} from "@/lib/admin/controlStore";
import * as useRequireSessionMod from "@/lib/session/useRequireSession";
import * as supabaseClient from "@/lib/supabase/client";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => createElement("a", { href, ...props }, children),
}));

describe("controlStore", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    window.localStorage.clear();
    resetControlCache();
  });

  afterEach(() => {
    cleanup();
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

  it("seeds default managedUsers (4 users), accessPolicies, and accreditation/ranking/esg slices", () => {
    const defaults = createDefaultControlState();

    expect(defaults.managedUsers).toHaveLength(4);
    expect(defaults.managedUsers.map((u) => u.role)).toEqual([
      "admin",
      "owner",
      "reviewer",
      "viewer",
    ]);
    expect(defaults.activePreviewUserId).toBeNull();

    expect(Object.keys(defaults.accessPolicies)).toEqual([
      "admin",
      "owner",
      "reviewer",
      "viewer",
      "guest",
    ]);
    expect(defaults.accessPolicies.admin).toMatchObject({
      role: "admin",
      canEdit: true,
      canApprove: true,
    });
    expect(defaults.accessPolicies.admin.allowedModuleIds).toHaveLength(15);
    expect(defaults.accessPolicies.reviewer).toMatchObject({
      role: "reviewer",
      canEdit: false,
      canApprove: true,
    });
    expect(defaults.accessPolicies.viewer).toMatchObject({
      role: "viewer",
      canEdit: false,
      canApprove: false,
    });

    expect(defaults.accreditation.autoDeriveKpis).toBe(true);
    expect(defaults.accreditation.kpis.length).toBeGreaterThan(0);
    expect(defaults.accreditation.criteria.length).toBeGreaterThan(0);
    expect(defaults.accreditation.gapAlerts.length).toBeGreaterThan(0);
    expect(defaults.accreditation.upcomingSubmissions.length).toBeGreaterThan(0);

    expect(defaults.ranking.autoDeriveKpis).toBe(true);
    expect(defaults.ranking.kpis.length).toBeGreaterThan(0);
    expect(defaults.ranking.pillars.length).toBeGreaterThan(0);
    expect(defaults.ranking.insights.length).toBeGreaterThan(0);
    expect(defaults.ranking.compositeContribution.length).toBeGreaterThan(0);

    expect(defaults.esg.autoDeriveKpis).toBe(true);
    expect(defaults.esg.kpis.length).toBeGreaterThan(0);
    expect(defaults.esg.pillars.length).toBeGreaterThan(0);
    expect(defaults.esg.notes.length).toBeGreaterThan(0);
    expect(defaults.esg.sdgCoverage.length).toBeGreaterThan(0);
  });

  it("hydrates backward-compatibly when an older snapshot omits managedUsers, accessPolicies, accreditation, ranking, and esg", () => {
    const defaults = createDefaultControlState();
    const legacySnapshot = {
      version: defaults.version,
      autoDeriveKpis: defaults.autoDeriveKpis,
      overview: {
        ...defaults.overview,
        institutionName: "Legacy Snapshot University",
      },
      modules: defaults.modules,
      validationGates: defaults.validationGates,
      connectors: defaults.connectors,
      domainOwners: defaults.domainOwners,
      auditLog: defaults.auditLog,
    };

    window.localStorage.setItem(
      CONTROL_STORAGE_KEY,
      JSON.stringify(legacySnapshot),
    );

    const hydrated = readStoredControlState();
    expect(hydrated).not.toBeNull();
    expect(hydrated?.overview.institutionName).toBe(
      "Legacy Snapshot University",
    );
    expect(hydrated?.managedUsers).toHaveLength(4);
    expect(hydrated?.activePreviewUserId).toBeNull();
    expect(hydrated?.accessPolicies.admin.allowedModuleIds).toHaveLength(15);
    expect(hydrated?.accreditation.criteria).toEqual(
      defaults.accreditation.criteria,
    );
    expect(hydrated?.ranking.pillars).toEqual(defaults.ranking.pillars);
    expect(hydrated?.esg.pillars).toEqual(defaults.esg.pillars);
  });

  it("derives status and recomputes KPIs for Module 02–04 slices (accreditation, ranking, esg)", () => {
    const defaults = createDefaultControlState();

    // Module 02: Accreditation criteria normalization & KPI derivation
    const updatedCriteria = normalizeNaacCriteria(
      defaults.accreditation.criteria.map((item, idx) => {
        if (idx === 0) return { ...item, scorePct: 112, pendingDocs: 1.6 };
        if (idx === 1) return { ...item, scorePct: 68, pendingDocs: 3 };
        return { ...item, scorePct: 45, pendingDocs: 2 };
      }),
    );
    expect(updatedCriteria[0].scorePct).toBe(100);
    expect(updatedCriteria[0].pendingDocs).toBe(2);
    expect(updatedCriteria[0].status).toBe("on_track");
    expect(updatedCriteria[1].status).toBe("watch");
    expect(updatedCriteria[2].status).toBe("at_risk");

    const accKpis = recomputeAccreditationKpis({
      ...defaults.accreditation,
      criteria: updatedCriteria,
    });
    expect(accKpis.find((k) => k.id === "criteria-on-track")).toMatchObject({
      value: "1",
      unit: `/ ${updatedCriteria.length}`,
    });
    const expectedPendingDocs =
      2 + 3 + (updatedCriteria.length - 2) * 2;
    expect(accKpis.find((k) => k.id === "evidence-pending")?.value).toBe(
      String(expectedPendingDocs),
    );

    // Module 03: Ranking pillars normalization & weighted composite KPI derivation
    const updatedPillars = normalizeNirfPillars(
      defaults.ranking.pillars.map((pillar, idx) => ({
        ...pillar,
        weightPct: idx === 0 ? 60 : 40 / Math.max(1, defaults.ranking.pillars.length - 1),
        readinessPct: idx === 0 ? 90 : 50,
      })),
    );
    expect(updatedPillars[0].status).toBe("on_track");
    expect(updatedPillars[1].status).toBe("at_risk");

    const rankKpis = recomputeRankingKpis({
      ...defaults.ranking,
      pillars: updatedPillars,
    });
    expect(rankKpis.find((k) => k.id === "pillars-on-track")).toMatchObject({
      value: "1",
      unit: `/ ${updatedPillars.length}`,
    });
    const totalWeight = updatedPillars.reduce((s, p) => s + p.weightPct, 0);
    const weightedSum = updatedPillars.reduce(
      (s, p) => s + p.weightPct * p.readinessPct,
      0,
    );
    expect(rankKpis.find((k) => k.id === "nirf-composite")?.value).toBe(
      (weightedSum / totalWeight).toFixed(1),
    );

    // Module 04: ESG pillars normalization & average composite KPI derivation
    const updatedEsgPillars = normalizeEsgPillars(
      defaults.esg.pillars.map((pillar, idx) => ({
        ...pillar,
        scorePct: idx === 0 ? 85 : 65,
      })),
    );
    expect(updatedEsgPillars[0].status).toBe("on_track");
    expect(updatedEsgPillars[1].status).toBe("watch");

    const esgKpis = recomputeEsgKpis({
      ...defaults.esg,
      pillars: updatedEsgPillars,
    });
    const expectedAvg = Math.round(
      updatedEsgPillars.reduce((s, p) => s + p.scorePct, 0) /
        updatedEsgPillars.length,
    );
    expect(esgKpis.find((k) => k.id === "esg-composite")).toMatchObject({
      value: String(expectedAvg),
      subtext: expectedAvg >= 80 ? "On Track" : "Watch",
    });
  });

  it("auto-derives Module 02–04 statuses and KPIs on commitState when autoDeriveKpis is enabled", () => {
    const { result, unmount } = renderHook(() => useAcadIQControlState());

    act(() => {
      result.current.commitState((prev) => ({
        ...prev,
        accreditation: {
          ...prev.accreditation,
          autoDeriveKpis: true,
          criteria: prev.accreditation.criteria.map((c) => ({
            ...c,
            scorePct: 88,
            pendingDocs: 1,
          })),
        },
        ranking: {
          ...prev.ranking,
          autoDeriveKpis: true,
          pillars: prev.ranking.pillars.map((p) => ({
            ...p,
            readinessPct: 80,
          })),
        },
        esg: {
          ...prev.esg,
          autoDeriveKpis: true,
          pillars: prev.esg.pillars.map((p) => ({
            ...p,
            scorePct: 55,
          })),
        },
      }));
    });

    expect(
      result.current.state.accreditation.criteria.every(
        (c) => c.status === "on_track",
      ),
    ).toBe(true);
    expect(
      result.current.state.accreditation.kpis.find(
        (k) => k.id === "criteria-on-track",
      )?.value,
    ).toBe(String(result.current.state.accreditation.criteria.length));
    expect(
      result.current.state.accreditation.kpis.find(
        (k) => k.id === "evidence-pending",
      )?.value,
    ).toBe(String(result.current.state.accreditation.criteria.length));

    expect(
      result.current.state.ranking.pillars.every(
        (p) => p.status === "on_track",
      ),
    ).toBe(true);
    expect(
      result.current.state.ranking.kpis.find((k) => k.id === "nirf-composite")
        ?.value,
    ).toBe("80.0");

    expect(
      result.current.state.esg.pillars.every((p) => p.status === "at_risk"),
    ).toBe(true);
    expect(
      result.current.state.esg.kpis.find((k) => k.id === "esg-composite"),
    ).toMatchObject({
      value: "55",
      subtext: "At Risk",
    });

    unmount();
  });

  it("uses AcadIQ University as default institutionName fallback with zero hardcoded university names", () => {
    const defaults = createDefaultControlState();
    expect(defaults.overview.institutionName).toBe(DEFAULT_INSTITUTION_NAME);
    expect(defaults.overview.institutionName).toBe("AcadIQ University");
    expect(defaults.overview.institutionName).not.toMatch(/christ/i);

    const blankNameSnapshot = {
      ...defaults,
      overview: {
        ...defaults.overview,
        institutionName: "   ",
      },
    };
    window.localStorage.setItem(
      CONTROL_STORAGE_KEY,
      JSON.stringify(blankNameSnapshot),
    );
    expect(readStoredControlState()?.overview.institutionName).toBe(
      "AcadIQ University",
    );
  });

  it("tracks isHydrating, lastSyncedAt, and error state during hydrateControlStateFromBackend", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-sync-test",
    );

    const remoteState = createDefaultControlState();
    remoteState.overview.institutionName = "Synced Polytechnic";

    let resolveFetch!: (value: Response) => void;
    const pendingResponse = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockReturnValueOnce(pendingResponse)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Database temporarily offline" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        }),
      );

    const { result, unmount } = renderHook(() => useControlState());

    let hydrationPromise!: Promise<void>;
    act(() => {
      hydrationPromise = hydrateControlStateFromBackend("jwt-sync-test");
    });

    await waitFor(() => {
      expect(result.current.isHydrating).toBe(true);
    });
    expect(getControlSyncState().isHydrating).toBe(true);

    resolveFetch(
      new Response(JSON.stringify(remoteState), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await act(async () => {
      await hydrationPromise;
    });

    expect(result.current.isHydrating).toBe(false);
    expect(result.current.syncStatus).toBe("synced");
    expect(result.current.syncError).toBeNull();
    expect(result.current.lastSyncedAt).not.toBeNull();
    expect(result.current.state.overview.institutionName).toBe(
      "Synced Polytechnic",
    );

    await act(async () => {
      await hydrateControlStateFromBackend("jwt-sync-test");
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.current.isHydrating).toBe(false);
    expect(result.current.syncStatus).toBe("error");
    expect(result.current.syncError).toBe("Database temporarily offline");

    act(() => {
      clearControlStateCache();
    });
    expect(result.current.syncStatus).toBe("local-only");
    expect(result.current.lastSyncedAt).toBeNull();
    expect(result.current.hasPersistedOverrides).toBe(false);
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).toBeNull();

    unmount();
  });

  it("preserves server-computed empirical KPIs, decimal framework scores, and empty mix when autoDeriveKpis is true", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-empirical",
    );

    const serverState = createDefaultControlState();
    serverState.autoDeriveKpis = true;
    serverState.overview = {
      ...serverState.overview,
      institutionName: "Empirical University",
      isEmptyWorkspace: true,
      kpis: [
        {
          id: "overall-readiness",
          label: "Overall Readiness",
          value: 74.5,
          unit: "%",
          accent: "primary",
        },
        {
          id: "verified-records",
          label: "Verified Records",
          value: 12,
          accent: "blue",
        },
        {
          id: "pending-review",
          label: "Pending Review",
          value: 3,
          accent: "gold",
        },
        {
          id: "open-observations",
          label: "Open Observations",
          value: 2,
          accent: "gold",
        },
      ],
      frameworkReadiness: serverState.overview.frameworkReadiness.map(
        (fw, idx) => ({
          ...fw,
          scorePct: idx === 0 ? 82.4 : 79.6,
          status: idx === 0 ? "on_track" : "watch",
          targetElements: 50,
          verifiedCount: idx === 0 ? 41 : 40,
          pendingCount: 2,
        }),
      ),
      dataConfidenceMix: [
        {
          id: "verified",
          label: "Verified Data",
          percentage: 0,
          color: "#10B981",
          elementCount: 0,
        },
        {
          id: "needs_review",
          label: "Needs Review",
          percentage: 0,
          color: "#F59E0B",
          elementCount: 0,
        },
        {
          id: "unverified",
          label: "Unverified / Draft",
          percentage: 0,
          color: "#64748B",
          elementCount: 0,
        },
      ],
    };

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(serverState), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const { result, unmount } = renderHook(() => useAcadIQControlState());
    await act(async () => {
      await hydrateControlStateFromApi("jwt-empirical");
    });

    expect(
      result.current.state.overview.kpis.find(
        (k) => k.id === "overall-readiness",
      )?.value,
    ).toBe(74.5);
    expect(result.current.state.overview.frameworkReadiness[0].scorePct).toBe(
      82.4,
    );
    expect(result.current.state.overview.frameworkReadiness[1].scorePct).toBe(
      79.6,
    );
    expect(result.current.state.overview.frameworkReadiness[1].status).toBe(
      "watch",
    );
    expect(
      result.current.state.overview.dataConfidenceMix[0].percentage,
    ).toBe(0);

    // Unrelated cycle edit must NOT overwrite server-computed empirical KPIs or confidence mix
    act(() => {
      result.current.commitState((prev) => ({
        ...prev,
        overview: {
          ...prev.overview,
          reportingCycle: "AY 2026-27",
        },
      }));
    });

    expect(result.current.state.overview.reportingCycle).toBe("AY 2026-27");
    expect(
      result.current.state.overview.kpis.find(
        (k) => k.id === "overall-readiness",
      )?.value,
    ).toBe(74.5);
    expect(
      result.current.state.overview.dataConfidenceMix[0].percentage,
    ).toBe(0);
    expect(result.current.state.overview.frameworkReadiness[0].scorePct).toBe(
      82.4,
    );

    unmount();
  });
});

describe("DashboardShell", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetControlCache();
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    vi.spyOn(supabaseClient, "useSupabaseAuthStatus").mockReturnValue({
      configured: true,
      loading: false,
      user: null,
      email: null,
      signOut: vi.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders AcadIQ University generic fallback when me and props omit institutionName", () => {
    vi.spyOn(useRequireSessionMod, "useRequireSession").mockReturnValue({
      status: "authenticated",
      me: null,
      accessToken: "jwt-1",
      email: "user@acadiq.edu",
      username: "user",
      role: "admin",
      error: null,
      refresh: vi.fn().mockResolvedValue(undefined),
    });

    render(
      createElement(
        DashboardShell,
        {
          activeModuleId: 1,
          moduleEyebrow: "OVERVIEW",
          title: "Institutional Overview",
          subtitle: "Executive command centre",
        },
        createElement("div", null, "Shell Child Content"),
      ),
    );

    expect(screen.getAllByText("AcadIQ University").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(document.body.textContent).not.toMatch(/christ/i);
    expect(screen.getByText("Shell Child Content")).toBeInTheDocument();
    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("link", { name: /Control Center/i }),
    ).toHaveAttribute("href", "/dashboard/admin");
  });

  it("prefers live me.institution_name over props fallback, displays role badge, and hides Control Center for non-admins", () => {
    vi.spyOn(useRequireSessionMod, "useRequireSession").mockReturnValue({
      status: "authenticated",
      me: {
        user_id: "u-rev-1",
        institution_name: "Global Research Institute",
        full_name: "Dr. Reviewer",
        email: "reviewer@gri.edu",
        role: "reviewer",
        is_admin: false,
        active: true,
        must_change_password: false,
        permissions: [{ action: "read", resource: "record" }],
      },
      accessToken: "jwt-rev",
      email: "reviewer@gri.edu",
      username: "reviewer",
      role: "viewer",
      error: null,
      refresh: vi.fn().mockResolvedValue(undefined),
    });

    render(
      createElement(
        DashboardShell,
        {
          activeModuleId: 1,
          moduleEyebrow: "OVERVIEW",
          title: "Institutional Overview",
          subtitle: "Executive command centre",
          institutionName: "Fallback College",
        },
        createElement("div", null, "Reviewer Content"),
      ),
    );

    expect(
      screen.getAllByText("Global Research Institute").length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("Fallback College")).not.toBeInTheDocument();
    expect(screen.getByTestId("dashboard-role-badge")).toHaveTextContent(
      "reviewer",
    );
    const header = screen.getByRole("banner");
    expect(
      within(header).queryByRole("link", { name: /Control Center/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Reviewer Content")).toBeInTheDocument();
  });

  it("renders session verification state while useRequireSession is loading", () => {
    vi.spyOn(useRequireSessionMod, "useRequireSession").mockReturnValue({
      status: "loading",
      me: null,
      accessToken: null,
      email: null,
      username: null,
      role: null,
      error: null,
      refresh: vi.fn().mockResolvedValue(undefined),
    });

    render(
      createElement(
        DashboardShell,
        {
          activeModuleId: 0,
          moduleEyebrow: "ADMINISTRATION",
          title: "Platform Control Center",
          subtitle: "Admin console",
        },
        createElement("div", null, "Admin Secret Content"),
      ),
    );

    expect(
      screen.getByText("Verifying institutional session..."),
    ).toBeInTheDocument();
    expect(screen.queryByText("Admin Secret Content")).not.toBeInTheDocument();
  });
});
