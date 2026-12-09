import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { AdminControlCenterView } from "@/components/dashboard/admin/AdminControlCenterView";
import { readStoredControlState } from "@/lib/admin/controlStore";

describe("AdminControlCenterView", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("renders all 5 control tabs and persists institution & cycle changes", () => {
    render(<AdminControlCenterView />);

    const tablist = screen.getByRole("tablist", {
      name: "Admin control sections",
    });
    expect(within(tablist).getAllByRole("tab")).toHaveLength(5);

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
});
