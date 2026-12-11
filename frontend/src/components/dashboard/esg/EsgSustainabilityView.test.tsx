import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { EsgSustainabilityView } from "@/components/dashboard/esg/EsgSustainabilityView";
import {
  ESG_PILLARS,
  SDG_COVERAGE_ROWS,
  SUSTAINABILITY_NOTES,
} from "@/data/esgMock";
import {
  clearStoredControlState,
  createDefaultControlState,
  writeStoredControlState,
} from "@/lib/admin/controlStore";

describe("EsgSustainabilityView", () => {
  beforeEach(() => {
    clearStoredControlState();
  });
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<EsgSustainabilityView />);

    const kpiSection = screen.getByRole("region", {
      name: "ESG and sustainability key performance indicators",
    });

    expect(within(kpiSection).getByText("ESG Composite")).toBeInTheDocument();
    expect(within(kpiSection).getByText("68")).toBeInTheDocument();

    expect(within(kpiSection).getByText("SDGs Mapped")).toBeInTheDocument();
    expect(within(kpiSection).getByText("11")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Environmental Data")).toBeInTheDocument();
    expect(within(kpiSection).getByText("54")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Social Score")).toBeInTheDocument();
    expect(within(kpiSection).getByText("79")).toBeInTheDocument();
  });

  it("renders all 3 ESG pillars with their percentages", () => {
    render(<EsgSustainabilityView />);

    expect(ESG_PILLARS).toHaveLength(3);

    const expectedPillars = [
      { name: "Environmental", pct: "54%" },
      { name: "Social", pct: "79%" },
      { name: "Governance", pct: "74%" },
    ];

    for (const { name, pct } of expectedPillars) {
      const rowButton = screen.getByRole("button", {
        name: new RegExp(name, "i"),
      });
      expect(rowButton).toBeInTheDocument();
      expect(within(rowButton).getByText(pct)).toBeInTheDocument();
    }
  });

  it("expands a pillar detail region on click and collapses it on second click", () => {
    render(<EsgSustainabilityView />);

    const environmentalButton = screen.getByRole("button", {
      name: /Environmental/i,
    });
    expect(environmentalButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Environmental pillar details" }),
    ).not.toBeInTheDocument();

    fireEvent.click(environmentalButton);

    expect(environmentalButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "Environmental pillar details",
    });
    expect(detailPanel).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Campus Operations & Sustainability Cell"),
    ).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Energy, water & waste logs partially manual"),
    ).toBeInTheDocument();

    fireEvent.click(environmentalButton);

    expect(environmentalButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Environmental pillar details" }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Sustainability Notes and all 3 SDG Coverage rows", () => {
    render(<EsgSustainabilityView />);

    expect(SUSTAINABILITY_NOTES).toHaveLength(3);
    for (const note of SUSTAINABILITY_NOTES) {
      expect(screen.getByText(note.message)).toBeInTheDocument();
    }

    expect(SDG_COVERAGE_ROWS).toHaveLength(3);
    const sdgTable = screen.getByRole("table");

    expect(within(sdgTable).getByText("SDG 4")).toBeInTheDocument();
    expect(within(sdgTable).getByText("Quality Education")).toBeInTheDocument();

    expect(within(sdgTable).getByText("SDG 5")).toBeInTheDocument();
    expect(within(sdgTable).getByText("Gender Equality")).toBeInTheDocument();

    expect(within(sdgTable).getByText("SDG 13")).toBeInTheDocument();
    expect(within(sdgTable).getByText("Climate Action")).toBeInTheDocument();
  });

  it("syncs updated Module 04 pillar percentage from stored control state", () => {
    const state = createDefaultControlState();
    state.esg.pillars = state.esg.pillars.map((pillar, idx) =>
      idx === 0 ? { ...pillar, scorePct: 67 } : pillar,
    );
    writeStoredControlState(state);

    render(<EsgSustainabilityView />);

    const environmentalButton = screen.getByRole("button", {
      name: /Environmental/i,
    });
    expect(within(environmentalButton).getByText("67%")).toBeInTheDocument();
  });
});
