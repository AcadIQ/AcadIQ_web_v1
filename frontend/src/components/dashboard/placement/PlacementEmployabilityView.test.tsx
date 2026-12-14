import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlacementEmployabilityView } from "@/components/dashboard/placement/PlacementEmployabilityView";
import {
  EMPLOYABILITY_SIGNALS,
  PLACEMENT_FUNNEL_STAGES,
} from "@/data/placementMock";

describe("PlacementEmployabilityView", () => {
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<PlacementEmployabilityView />);

    const kpiSection = screen.getByRole("region", {
      name: "Placement and employability key performance indicators",
    });

    expect(within(kpiSection).getByText("Placement Rate")).toBeInTheDocument();
    expect(within(kpiSection).getByText("87")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Avg. Package")).toBeInTheDocument();
    expect(within(kpiSection).getByText("6.4")).toBeInTheDocument();

    expect(
      within(kpiSection).getByText("Recruiters Visited"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getByText("96")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Skill-Gap Flags")).toBeInTheDocument();
    expect(within(kpiSection).getByText("12")).toBeInTheDocument();
  });

  it("renders all 5 funnel stages with their display counts", () => {
    render(<PlacementEmployabilityView />);

    const funnelSection = screen.getByRole("region", {
      name: "Placement funnel",
    });

    const expectedStages = [
      { stage: "Eligible Batch", count: "1,180" },
      { stage: "Registered", count: "1,094" },
      { stage: "Interviewed", count: "1,050" },
      { stage: "Offers Made", count: "1,071" },
      { stage: "Offers Accepted", count: "1,027" },
    ];

    expect(PLACEMENT_FUNNEL_STAGES).toHaveLength(5);

    for (const { stage, count } of expectedStages) {
      const stageButton = within(funnelSection).getByRole("button", {
        name: new RegExp(stage, "i"),
      });
      expect(stageButton).toBeInTheDocument();
      expect(within(stageButton).getByText(count)).toBeInTheDocument();
    }
  });

  it("expands a stage detail region on click and collapses it on second click", () => {
    render(<PlacementEmployabilityView />);

    const registeredButton = screen.getByRole("button", {
      name: /Registered/i,
    });
    expect(registeredButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Registered details" }),
    ).not.toBeInTheDocument();

    fireEvent.click(registeredButton);

    expect(registeredButton).toHaveAttribute("aria-expanded", "true");
    const detailRegion = screen.getByRole("region", {
      name: "Registered details",
    });
    expect(
      within(detailRegion).getByText("Placement & Career Services"),
    ).toBeInTheDocument();
    expect(
      within(detailRegion).getByText(
        /Opted into campus placement drives \(86 opted for higher studies\)/i,
      ),
    ).toBeInTheDocument();

    fireEvent.click(registeredButton);

    expect(registeredButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Registered details" }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Employability Signals", () => {
    render(<PlacementEmployabilityView />);

    const signalsSection = screen.getByRole("region", {
      name: "Employability signals",
    });

    expect(EMPLOYABILITY_SIGNALS).toHaveLength(3);
    expect(within(signalsSection).getByText("3 signals")).toBeInTheDocument();

    for (const signal of EMPLOYABILITY_SIGNALS) {
      expect(within(signalsSection).getByText(signal.message)).toBeInTheDocument();
    }
  });
});
