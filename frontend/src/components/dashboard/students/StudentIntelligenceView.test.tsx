import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StudentIntelligenceView } from "@/components/dashboard/students/StudentIntelligenceView";
import { LIFECYCLE_ALERTS, STUDENT_FUNNEL_STAGES } from "@/data/studentMock";

describe("StudentIntelligenceView", () => {
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<StudentIntelligenceView />);

    const kpiSection = screen.getByRole("region", {
      name: "Student intelligence key performance indicators",
    });

    expect(within(kpiSection).getByText("Total Students")).toBeInTheDocument();
    expect(within(kpiSection).getByText("4,930")).toBeInTheDocument();

    expect(within(kpiSection).getByText("At-Risk Flags")).toBeInTheDocument();
    expect(within(kpiSection).getByText("146")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Retention Rate")).toBeInTheDocument();
    expect(within(kpiSection).getByText("93.2")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Placement Rate")).toBeInTheDocument();
    expect(within(kpiSection).getByText("87")).toBeInTheDocument();
  });

  it("renders all 5 lifecycle funnel stages with expected counts", () => {
    render(<StudentIntelligenceView />);

    expect(STUDENT_FUNNEL_STAGES).toHaveLength(5);

    const funnelSection = screen.getByRole("region", {
      name: "Student lifecycle funnel",
    });

    const expectedStages = [
      { stage: "Admitted", displayCount: "5,120" },
      { stage: "Enrolled & Active", displayCount: "4,930" },
      { stage: "Flagged At-Risk", displayCount: "146" },
      { stage: "Graduating Batch", displayCount: "1,180" },
      { stage: "Placed", displayCount: "1,027" },
    ];

    for (const { stage, displayCount } of expectedStages) {
      const stageButton = within(funnelSection).getByRole("button", {
        name: new RegExp(stage, "i"),
      });
      expect(stageButton).toBeInTheDocument();
      expect(within(stageButton).getByText(displayCount)).toBeInTheDocument();
    }
  });

  it("expands a funnel stage detail region on click and collapses it on second click", () => {
    render(<StudentIntelligenceView />);

    const funnelSection = screen.getByRole("region", {
      name: "Student lifecycle funnel",
    });

    const admittedButton = within(funnelSection).getByRole("button", {
      name: /Admitted/i,
    });
    expect(admittedButton).toHaveAttribute("aria-expanded", "false");
    expect(
      within(funnelSection).queryByText("Office of Admissions"),
    ).not.toBeInTheDocument();
    expect(
      within(funnelSection).queryByText(
        "Sanctioned intake & confirmed offers across UG/PG/PhD",
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(admittedButton);

    expect(admittedButton).toHaveAttribute("aria-expanded", "true");
    expect(
      within(funnelSection).getByText("Office of Admissions"),
    ).toBeInTheDocument();
    expect(
      within(funnelSection).getByText(
        "Sanctioned intake & confirmed offers across UG/PG/PhD",
      ),
    ).toBeInTheDocument();

    fireEvent.click(admittedButton);

    expect(admittedButton).toHaveAttribute("aria-expanded", "false");
    expect(
      within(funnelSection).queryByText("Office of Admissions"),
    ).not.toBeInTheDocument();
    expect(
      within(funnelSection).queryByText(
        "Sanctioned intake & confirmed offers across UG/PG/PhD",
      ),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Lifecycle Alerts", () => {
    render(<StudentIntelligenceView />);

    const alertsSection = screen.getByRole("region", {
      name: "Student lifecycle alerts",
    });

    expect(LIFECYCLE_ALERTS).toHaveLength(3);
    for (const alert of LIFECYCLE_ALERTS) {
      expect(
        within(alertsSection).getByText(alert.message),
      ).toBeInTheDocument();
    }
  });
});
