import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CurriculumIntelligenceView } from "@/components/dashboard/curriculum/CurriculumIntelligenceView";
import {
  CURRICULUM_DEPARTMENTS,
  CURRICULUM_SIGNALS,
  INDUSTRY_WATCHLIST,
} from "@/data/curriculumMock";

describe("CurriculumIntelligenceView", () => {
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<CurriculumIntelligenceView />);

    const kpiSection = screen.getByRole("region", {
      name: "Curriculum intelligence key performance indicators",
    });

    expect(within(kpiSection).getByText("Courses Mapped")).toBeInTheDocument();
    expect(within(kpiSection).getByText("384")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Industry-Aligned")).toBeInTheDocument();
    expect(within(kpiSection).getByText("71")).toBeInTheDocument();

    expect(
      within(kpiSection).getByText("Skill Gaps Flagged"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getByText("12")).toBeInTheDocument();

    expect(within(kpiSection).getByText("CO-PO Mapping")).toBeInTheDocument();
    expect(within(kpiSection).getByText("94")).toBeInTheDocument();
  });

  it("renders all 4 department rows with their completeness percentages", () => {
    render(<CurriculumIntelligenceView />);

    const expectedDepartments = [
      { name: "Computer Science", pct: "97%" },
      { name: "Mathematics", pct: "91%" },
      { name: "Commerce", pct: "83%" },
      { name: "Life Sciences", pct: "76%" },
    ];

    expect(CURRICULUM_DEPARTMENTS).toHaveLength(4);

    for (const { name, pct } of expectedDepartments) {
      const rowButton = screen.getByRole("button", {
        name: new RegExp(name, "i"),
      });
      expect(rowButton).toBeInTheDocument();
      expect(within(rowButton).getByText(pct)).toBeInTheDocument();
    }
  });

  it("expands a department detail region on click and collapses it on second click", () => {
    render(<CurriculumIntelligenceView />);

    const csButton = screen.getByRole("button", {
      name: /Computer Science/i,
    });
    expect(csButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", {
        name: "Computer Science mapping details",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(csButton);

    expect(csButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "Computer Science mapping details",
    });
    expect(within(detailPanel).getByText("Owning Unit")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("School of Computing"),
    ).toBeInTheDocument();
    expect(within(detailPanel).getByText("Courses Mapped")).toBeInTheDocument();
    expect(within(detailPanel).getByText("112")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Verification Detail"),
    ).toBeInTheDocument();
    expect(
      within(detailPanel).getByText(
        "Full CO-PO-PSO matrix verified by Board of Studies",
      ),
    ).toBeInTheDocument();

    fireEvent.click(csButton);

    expect(csButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", {
        name: "Computer Science mapping details",
      }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Curriculum Signals and all 3 Industry-Relevance Watchlist rows", () => {
    render(<CurriculumIntelligenceView />);

    expect(CURRICULUM_SIGNALS).toHaveLength(3);
    for (const signal of CURRICULUM_SIGNALS) {
      expect(screen.getByText(signal.message)).toBeInTheDocument();
    }

    expect(INDUSTRY_WATCHLIST).toHaveLength(3);
    const table = screen.getByRole("table");
    expect(within(table).getByText("BCom Finance")).toBeInTheDocument();
    expect(within(table).getByText("BSc CS")).toBeInTheDocument();
    expect(within(table).getByText("BA Economics")).toBeInTheDocument();
  });
});
