import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ResearchInnovationView } from "@/components/dashboard/research/ResearchInnovationView";
import {
  OUTPUT_MIX_SEGMENTS,
  RESEARCH_OUTPUT_CATEGORIES,
  RESEARCH_SIGNALS,
} from "@/data/researchMock";

describe("ResearchInnovationView", () => {
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<ResearchInnovationView />);

    const kpiSection = screen.getByRole("region", {
      name: "Research and innovation key performance indicators",
    });

    expect(within(kpiSection).getByText("Publications")).toBeInTheDocument();
    expect(within(kpiSection).getByText("412")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Patents Filed")).toBeInTheDocument();
    expect(within(kpiSection).getByText("19")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Funded Projects")).toBeInTheDocument();
    expect(within(kpiSection).getByText("27")).toBeInTheDocument();

    expect(within(kpiSection).getByText("PhD Output")).toBeInTheDocument();
    expect(within(kpiSection).getByText("31")).toBeInTheDocument();
  });

  it("renders all 5 output categories with their counts", () => {
    render(<ResearchInnovationView />);

    expect(RESEARCH_OUTPUT_CATEGORIES).toHaveLength(5);

    const outputSection = screen.getByRole("region", {
      name: "Research Output by Category",
    });

    const expectedCategories = [
      { category: "Journal Publications", count: "412" },
      { category: "Citations", count: "3,180" },
      { category: "Patents Filed", count: "19" },
      { category: "Consultancy Projects", count: "12" },
      { category: "Start-ups Incubated", count: "5" },
    ];

    for (const { category, count } of expectedCategories) {
      const rowButton = within(outputSection).getByRole("button", {
        name: new RegExp(category, "i"),
      });
      expect(rowButton).toBeInTheDocument();
      expect(within(rowButton).getByText(count)).toBeInTheDocument();
    }
  });

  it("expands a category detail region on click and collapses it on second click", () => {
    render(<ResearchInnovationView />);

    const outputSection = screen.getByRole("region", {
      name: "Research Output by Category",
    });
    const citationsButton = within(outputSection).getByRole("button", {
      name: /Citations/i,
    });

    expect(citationsButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Citations details" }),
    ).not.toBeInTheDocument();

    fireEvent.click(citationsButton);

    expect(citationsButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "Citations details",
    });
    expect(detailPanel).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("NIRF PU · Scopus/WoS"),
    ).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Bibliometric Cell"),
    ).toBeInTheDocument();

    fireEvent.click(citationsButton);

    expect(citationsButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "Citations details" }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Research Signals and the Output Mix donut", () => {
    render(<ResearchInnovationView />);

    expect(RESEARCH_SIGNALS).toHaveLength(3);
    const signalsSection = screen.getByRole("region", {
      name: "Research and innovation signals",
    });
    for (const signal of RESEARCH_SIGNALS) {
      expect(within(signalsSection).getByText(signal.message)).toBeInTheDocument();
    }

    expect(OUTPUT_MIX_SEGMENTS).toHaveLength(3);
    const mixSection = screen.getByRole("region", {
      name: "Publication output mix",
    });
    const donutGroup = within(mixSection).getByRole("group", {
      name: "Publication output mix donut chart",
    });
    expect(donutGroup).toBeInTheDocument();

    expect(within(mixSection).getByText("Journal")).toBeInTheDocument();
    expect(within(mixSection).getByText("Conference")).toBeInTheDocument();
    expect(within(mixSection).getByText("Book chapters")).toBeInTheDocument();
  });
});
