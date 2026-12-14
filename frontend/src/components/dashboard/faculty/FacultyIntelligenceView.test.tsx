import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FacultyIntelligenceView } from "@/components/dashboard/faculty/FacultyIntelligenceView";
import {
  FACULTY_PRODUCTIVITY_MIX,
  FACULTY_QUALIFICATION_BANDS,
  FACULTY_SIGNALS,
} from "@/data/facultyMock";

describe("FacultyIntelligenceView", () => {
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<FacultyIntelligenceView />);

    const kpiSection = screen.getByRole("region", {
      name: "Faculty intelligence key performance indicators",
    });

    expect(within(kpiSection).getByText("Total Faculty")).toBeInTheDocument();
    expect(within(kpiSection).getByText("612")).toBeInTheDocument();

    expect(within(kpiSection).getByText("PhD Qualified")).toBeInTheDocument();
    expect(within(kpiSection).getByText("312")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Avg. Workload")).toBeInTheDocument();
    expect(within(kpiSection).getByText("16.4")).toBeInTheDocument();

    expect(
      within(kpiSection).getByText("PD Participation"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getByText("79")).toBeInTheDocument();
  });

  it("renders all 3 qualification bands with expected percentages", () => {
    render(<FacultyIntelligenceView />);

    expect(FACULTY_QUALIFICATION_BANDS).toHaveLength(3);

    const bandsSection = screen.getByRole("region", {
      name: "Faculty Strength by Qualification Band",
    });

    const expectedBands = [
      { label: "PhD Holders", share: "51%" },
      { label: "NET / SET Qualified", share: "34%" },
      { label: "Postgraduate Only", share: "15%" },
    ];

    for (const { label, share } of expectedBands) {
      const bandButton = within(bandsSection).getByRole("button", {
        name: new RegExp(label, "i"),
      });
      expect(bandButton).toBeInTheDocument();
      expect(within(bandButton).getByText(share)).toBeInTheDocument();
    }
  });

  it("expands a qualification band detail region on click and collapses it on second click", () => {
    render(<FacultyIntelligenceView />);

    const bandsSection = screen.getByRole("region", {
      name: "Faculty Strength by Qualification Band",
    });

    const phdButton = within(bandsSection).getByRole("button", {
      name: /PhD Holders/i,
    });
    expect(phdButton).toHaveAttribute("aria-expanded", "false");
    expect(
      within(bandsSection).queryByRole("region", { name: "PhD Holders details" }),
    ).not.toBeInTheDocument();

    fireEvent.click(phdButton);

    expect(phdButton).toHaveAttribute("aria-expanded", "true");
    const detailRegion = within(bandsSection).getByRole("region", {
      name: "PhD Holders details",
    });
    expect(detailRegion).toBeInTheDocument();
    expect(
      within(detailRegion).getByText("HRMS & Academic Affairs"),
    ).toBeInTheDocument();

    fireEvent.click(phdButton);

    expect(phdButton).toHaveAttribute("aria-expanded", "false");
    expect(
      within(bandsSection).queryByRole("region", { name: "PhD Holders details" }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Faculty Signals and the Faculty Productivity Mix donut", () => {
    render(<FacultyIntelligenceView />);

    const signalsSection = screen.getByRole("region", {
      name: "Faculty intelligence signals",
    });

    expect(FACULTY_SIGNALS).toHaveLength(3);
    for (const signal of FACULTY_SIGNALS) {
      expect(
        within(signalsSection).getByText(signal.message),
      ).toBeInTheDocument();
    }

    const productivitySection = screen.getByRole("region", {
      name: "Faculty productivity mix",
    });

    const donutGroup = within(productivitySection).getByRole("group", {
      name: "Faculty productivity mix donut chart",
    });
    expect(donutGroup).toBeInTheDocument();

    expect(FACULTY_PRODUCTIVITY_MIX).toHaveLength(3);
    expect(
      within(productivitySection).getByText("Actively publishing"),
    ).toBeInTheDocument();
    expect(
      within(productivitySection).getByText("Occasional"),
    ).toBeInTheDocument();
    expect(
      within(productivitySection).getByText("None logged"),
    ).toBeInTheDocument();
  });
});
