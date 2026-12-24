import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { AdminControlCenterView } from "@/components/dashboard/admin/AdminControlCenterView";
import {
  clearStoredControlState,
  readStoredControlState,
  resetControlCache,
} from "@/lib/admin/controlStore";
import * as supabaseClient from "@/lib/supabase/client";
import * as authApi from "@/lib/api/auth";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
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
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe("AdminControlCenterView", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    window.localStorage.clear();
    clearStoredControlState(false);
    resetControlCache();
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
  });

  afterEach(() => {
    cleanup();
    clearStoredControlState(false);
    resetControlCache();
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("renders all 7 control tabs and persists institution & cycle changes", () => {
    render(<AdminControlCenterView />);

    const tablist = screen.getByRole("tablist", {
      name: "Admin control sections",
    });
    expect(within(tablist).getAllByRole("tab")).toHaveLength(7);
    expect(
      within(tablist).getByRole("tab", { name: "Modules 02–04 Data" }),
    ).toBeInTheDocument();
    expect(
      within(tablist).getByRole("tab", { name: "Access & Users" }),
    ).toBeInTheDocument();

    const cycleInput = screen.getByLabelText("Active Cycle");
    fireEvent.change(cycleInput, { target: { value: "AY 2026–27 · Q1" } });

    const stored = readStoredControlState();
    expect(stored?.overview.reportingCycle).toBe("AY 2026–27 · Q1");
    expect(screen.getByText("Live Overrides Active (Synced)")).toBeInTheDocument();
  });

  it("updates framework readiness & auto-derives overall KPIs on the KPIs & Readiness tab", () => {
    render(<AdminControlCenterView />);

    fireEvent.click(screen.getByRole("tab", { name: "KPIs & Readiness" }));

    const naacSlider = screen.getByLabelText("NAAC readiness percentage");
    fireEvent.change(naacSlider, { target: { value: "55" } });

    const stored = readStoredControlState();
    const naac = stored?.overview.frameworkReadiness.find((f) => f.id === "naac");
    expect(naac?.scorePct).toBe(55);
    expect(naac?.status).toBe("at_risk");
  });

  it("adds and deletes observations in the Observations tab", () => {
    render(<AdminControlCenterView />);

    fireEvent.click(screen.getByRole("tab", { name: "Observations" }));

    fireEvent.change(screen.getByLabelText("Headline"), {
      target: { value: "Automated sensor telemetry restored" },
    });
    fireEvent.change(screen.getByLabelText("Detail"), {
      target: { value: "Smart campus meters synced into ESG pipelines." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add Observation" }));

    expect(
      screen.getByDisplayValue("Automated sensor telemetry restored"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete Automated sensor telemetry restored",
      }),
    );

    expect(
      screen.queryByDisplayValue("Automated sensor telemetry restored"),
    ).not.toBeInTheDocument();
  });

  it("toggles module rollout status and validation gates, and resets via inline confirmation", () => {
    render(<AdminControlCenterView />);

    fireEvent.click(screen.getByRole("tab", { name: "Modules & Owners" }));
    const mod2Group = screen.getByRole("group", {
      name: "Status for Accreditation & Quality",
    });
    fireEvent.click(within(mod2Group).getByRole("button", { name: "Live" }));

    expect(
      readStoredControlState()?.modules.find((m) => m.id === 2)?.status,
    ).toBe("live");

    fireEvent.click(screen.getByRole("tab", { name: "5-Level Validation" }));
    const gate5Checkbox = screen.getByLabelText("Enable Level 5");
    fireEvent.click(gate5Checkbox);
    expect(
      readStoredControlState()?.validationGates.find((g) => g.level === 5)
        ?.enabled,
    ).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Reset to Baseline" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Reset" }));

    expect(readStoredControlState()).toBeNull();
    expect(screen.getByText("Baseline Snapshot")).toBeInTheDocument();
  });

  it("switches to Access & Users, toggles user module permissions, and toggles preview mode", () => {
    render(<AdminControlCenterView />);

    fireEvent.click(screen.getByRole("tab", { name: "Access & Users" }));

    const panel = screen.getByRole("tabpanel", { name: "Access & Users" });
    expect(
      within(panel).getByText("Local Access Directory & Module Permissions"),
    ).toBeInTheDocument();

    const raoRow = within(panel)
      .getByText("Prof. Vikramaditya Rao")
      .closest("tr")!;
    const modulesBtn = within(raoRow).getByRole("button", {
      name: /\/ 15 modules/,
    });
    const initialModulesLabel = modulesBtn.textContent ?? "";
    fireEvent.click(modulesBtn);

    expect(
      within(panel).getByText(
        /Module Access \(01–15\) — Prof\. Vikramaditya Rao/,
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      within(panel).getByRole("button", { name: /^02\s*Accreditation & Quality$/ }),
    );
    expect(
      within(raoRow).getByRole("button", { name: /\/ 15 modules/ }).textContent,
    ).not.toBe(initialModulesLabel);

    fireEvent.click(
      within(raoRow).getByRole("button", { name: "Preview as User" }),
    );
    expect(
      within(panel).getByText("Live User Preview Active"),
    ).toBeInTheDocument();

    const stopButtons = within(panel).getAllByRole("button", {
      name: "Stop Preview",
    });
    fireEvent.click(stopButtons[0]);
    expect(
      within(panel).queryByText("Live User Preview Active"),
    ).not.toBeInTheDocument();
  });

  it("edits Modules 02–04 Data across Accreditation, Ranking, and ESG sub-tabs and resets to baseline", () => {
    render(<AdminControlCenterView />);

    fireEvent.click(screen.getByRole("tab", { name: "Modules 02–04 Data" }));

    // 02 Accreditation
    const c1ScoreSlider = screen.getByLabelText("C1 score percentage");
    fireEvent.change(c1ScoreSlider, { target: { value: "62" } });
    expect(
      readStoredControlState()?.accreditation.criteria.find(
        (c) => c.code === "C1",
      )?.scorePct,
    ).toBe(62);

    // 03 Ranking
    fireEvent.click(screen.getByRole("tab", { name: "03 Ranking" }));
    const tlrSlider = screen.getByLabelText("TLR readiness percentage");
    fireEvent.change(tlrSlider, { target: { value: "93" } });
    expect(
      readStoredControlState()?.ranking.pillars.find((p) => p.code === "TLR")
        ?.readinessPct,
    ).toBe(93);

    // 04 ESG
    fireEvent.click(screen.getByRole("tab", { name: "04 ESG" }));
    const envSlider = screen.getByLabelText(
      "Environmental readiness percentage",
    );
    fireEvent.change(envSlider, { target: { value: "72" } });
    expect(
      readStoredControlState()?.esg.pillars.find(
        (p) => p.id === "environmental",
      )?.scorePct,
    ).toBe(72);

    // Reset via Reset to Baseline -> Confirm Reset
    fireEvent.click(screen.getByRole("button", { name: "Reset to Baseline" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm Reset" }));

    expect(readStoredControlState()).toBeNull();
    expect(screen.getByText("Baseline Snapshot")).toBeInTheDocument();
  });

  it("blocks editing and renders 403 Apex Admin Access Required card for authenticated non-admin users", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    vi.spyOn(supabaseClient, "useSupabaseAuthStatus").mockReturnValue({
      configured: true,
      loading: false,
      user: { id: "user-owner-1", email: "owner@university.edu" } as never,
      email: "owner@university.edu",
      signOut: vi.fn(),
    });
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-owner",
    );
    const mockAuthMeData = {
      user_id: "user-owner-1",
      institution_name: "Christ University",
      full_name: "Domain Owner",
      email: "owner@university.edu",
      role: "owner" as const,
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      permissions: [] as { action: string; resource: string }[],
    };
    vi.spyOn(authApi, "fetchAuthMe").mockResolvedValue({
      ok: true,
      status: 200,
      data: mockAuthMeData,
    });

    render(<AdminControlCenterView />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "403 Apex Admin Access Required" }),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByRole("tablist", { name: "Admin control sections" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Back to Institutional Overview/i }),
    ).toHaveAttribute("href", "/dashboard");
  });
});
