import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { AccreditationQualityView } from "@/components/dashboard/accreditation/AccreditationQualityView";
import {
  ACCREDITATION_GAP_ALERTS,
  NAAC_CRITERIA_ITEMS,
  UPCOMING_SUBMISSIONS,
} from "@/data/accreditationMock";
import {
  clearStoredControlState,
  createDefaultControlState,
  writeStoredControlState,
} from "@/lib/admin/controlStore";

describe("AccreditationQualityView", () => {
  beforeEach(() => {
    clearStoredControlState();
  });
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<AccreditationQualityView />);

    const kpiSection = screen.getByRole("region", {
      name: "Accreditation key performance indicators",
    });

    expect(within(kpiSection).getByText("Frameworks Managed")).toBeInTheDocument();
    expect(within(kpiSection).getByText("6")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Criteria On Track")).toBeInTheDocument();
    expect(within(kpiSection).getByText("5")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Evidence Pending")).toBeInTheDocument();
    expect(within(kpiSection).getByText("23")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Next Submission")).toBeInTheDocument();
    expect(within(kpiSection).getByText("AQAR")).toBeInTheDocument();
  });

  it("renders all 7 NAAC criteria rows with their percentages", () => {
    render(<AccreditationQualityView />);

    const criteriaSection = screen.getByRole("region", {
      name: "NAAC criteria readiness status",
    });

    const expectedCriteria = [
      { name: "Curricular Aspects", pct: "90%" },
      { name: "Teaching-Learning", pct: "86%" },
      { name: "Research & Extension", pct: "58%" },
      { name: "Infrastructure", pct: "81%" },
      { name: "Student Support", pct: "77%" },
      { name: "Governance", pct: "74%" },
      { name: "Institutional Values", pct: "88%" },
    ];

    expect(NAAC_CRITERIA_ITEMS).toHaveLength(7);

    for (const { name, pct } of expectedCriteria) {
      const rowButton = within(criteriaSection).getByRole("button", {
        name: new RegExp(name, "i"),
      });
      expect(rowButton).toBeInTheDocument();
      expect(within(rowButton).getByText(pct)).toBeInTheDocument();
    }
  });

  it("expands a criterion detail panel on click and collapses it on second click", () => {
    render(<AccreditationQualityView />);

    const researchButton = screen.getByRole("button", {
      name: /Research & Extension/i,
    });
    expect(researchButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "C3 Research & Extension details" }),
    ).not.toBeInTheDocument();

    fireEvent.click(researchButton);

    expect(researchButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "C3 Research & Extension details",
    });
    expect(within(detailPanel).getByText("Owning Unit")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Office of Research"),
    ).toBeInTheDocument();
    expect(within(detailPanel).getByText("Tracked Metrics")).toBeInTheDocument();
    expect(within(detailPanel).getByText("10")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Pending Evidence"),
    ).toBeInTheDocument();
    expect(within(detailPanel).getByText("14 docs")).toBeInTheDocument();

    fireEvent.click(researchButton);

    expect(researchButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "C3 Research & Extension details" }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Gap Alerts and all 3 Upcoming Submissions", () => {
    render(<AccreditationQualityView />);

    const gapAlertsSection = screen.getByRole("region", {
      name: "Accreditation gap alerts",
    });
    const alertItems = within(gapAlertsSection).getAllByRole("listitem");
    expect(alertItems).toHaveLength(3);

    for (const alert of ACCREDITATION_GAP_ALERTS) {
      expect(
        within(gapAlertsSection).getByText(alert.message),
      ).toBeInTheDocument();
    }

    const submissionsSection = screen.getByRole("region", {
      name: "Upcoming accreditation submissions",
    });
    expect(UPCOMING_SUBMISSIONS).toHaveLength(3);

    expect(
      within(submissionsSection).getByText("AQAR 2025-26"),
    ).toBeInTheDocument();
    expect(within(submissionsSection).getByText("NAAC SSR")).toBeInTheDocument();
    expect(
      within(submissionsSection).getByText("NBA (CS Dept)"),
    ).toBeInTheDocument();
  });

  it("syncs updated Module 02 criterion percentage from stored control state", () => {
    const state = createDefaultControlState();
    state.accreditation.criteria = state.accreditation.criteria.map((item, idx) =>
      idx === 0 ? { ...item, scorePct: 95 } : item,
    );
    writeStoredControlState(state);

    render(<AccreditationQualityView />);

    const criteriaSection = screen.getByRole("region", {
      name: "NAAC criteria readiness status",
    });
    const curricularButton = within(criteriaSection).getByRole("button", {
      name: /Curricular Aspects/i,
    });
    expect(within(curricularButton).getByText("95%")).toBeInTheDocument();
  });
});
