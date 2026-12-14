import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ExaminationQualityView } from "@/components/dashboard/examination/ExaminationQualityView";
import {
  QUALITY_SIGNALS,
  SEMESTER_RESULT_TRENDS,
} from "@/data/examinationMock";

describe("ExaminationQualityView", () => {
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<ExaminationQualityView />);

    const kpiSection = screen.getByRole("region", {
      name: "Examination and academic quality key performance indicators",
    });

    expect(within(kpiSection).getByText("Avg. Pass Rate")).toBeInTheDocument();
    expect(within(kpiSection).getByText("91.4")).toBeInTheDocument();

    expect(
      within(kpiSection).getByText("CO/PO Attainment"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getByText("84")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Anomaly Flags")).toBeInTheDocument();
    expect(within(kpiSection).getByText("7")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Result Backlog")).toBeInTheDocument();
    expect(within(kpiSection).getByText("0")).toBeInTheDocument();
  });

  it("renders all 4 semester rows with their percentages", () => {
    render(<ExaminationQualityView />);

    const expectedSemesters = [
      { semester: "Sem 1 (last yr)", pct: "88%" },
      { semester: "Sem 2 (last yr)", pct: "90%" },
      { semester: "Sem 1 (this yr)", pct: "92%" },
      { semester: "Sem 2 (this yr)", pct: "91%" },
    ];

    expect(SEMESTER_RESULT_TRENDS).toHaveLength(4);

    for (const { semester, pct } of expectedSemesters) {
      const rowButton = screen.getByRole("button", {
        name: new RegExp(semester.replace(/[()]/g, "\\$&"), "i"),
      });
      expect(rowButton).toBeInTheDocument();
      expect(within(rowButton).getByText(pct)).toBeInTheDocument();
    }
  });

  it("expands a semester detail region on click and collapses it on second click", () => {
    render(<ExaminationQualityView />);

    const semButton = screen.getByRole("button", {
      name: /Sem 1 \(this yr\)/i,
    });
    expect(semButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", {
        name: "Sem 1 (this yr) result details",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(semButton);

    expect(semButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "Sem 1 (this yr) result details",
    });
    expect(within(detailPanel).getByText("Owning Unit")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Controller of Examinations"),
    ).toBeInTheDocument();
    expect(within(detailPanel).getByText("Cohort Size")).toBeInTheDocument();
    expect(within(detailPanel).getByText("4,910")).toBeInTheDocument();
    expect(within(detailPanel).getByText("Cycle Summary")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText(
        "Highest semester pass rate in the 4-cycle window",
      ),
    ).toBeInTheDocument();

    fireEvent.click(semButton);

    expect(semButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", {
        name: "Sem 1 (this yr) result details",
      }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Quality Signals", () => {
    render(<ExaminationQualityView />);

    expect(QUALITY_SIGNALS).toHaveLength(3);
    expect(screen.getByText("3 signals")).toBeInTheDocument();

    for (const signal of QUALITY_SIGNALS) {
      expect(screen.getByText(signal.message)).toBeInTheDocument();
    }
  });
});
