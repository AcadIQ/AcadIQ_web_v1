import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InstitutionalOverviewView } from "@/components/dashboard/overview/InstitutionalOverviewView";
import { KeyObservationsCard } from "@/components/dashboard/overview/KeyObservationsCard";
import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";

describe("InstitutionalOverviewView", () => {
  it("renders all 5 KPI values and labels from mock data", () => {
    render(<InstitutionalOverviewView data={OVERVIEW_MOCK_DATA} />);

    const kpiSection = screen.getByRole("region", {
      name: "Institutional key performance indicators",
    });

    expect(within(kpiSection).getByText("Overall Readiness")).toBeInTheDocument();
    expect(within(kpiSection).getByText("82")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Frameworks Tracked")).toBeInTheDocument();
    expect(within(kpiSection).getByText("5")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Open Gaps")).toBeInTheDocument();
    expect(within(kpiSection).getByText("17")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Data Confidence")).toBeInTheDocument();
    expect(within(kpiSection).getByText("71%")).toBeInTheDocument();

    expect(within(kpiSection).getByText("Modules Live")).toBeInTheDocument();
    expect(within(kpiSection).getByText("15 / 15")).toBeInTheDocument();
  });

  it("renders all 5 frameworks in FrameworkReadinessCard", () => {
    render(<InstitutionalOverviewView data={OVERVIEW_MOCK_DATA} />);

    const frameworkNames = [
      "NAAC",
      "NIRF",
      "ESG / SDG",
      "AQAR / IQAC",
      "Governance",
    ];

    for (const shortCode of frameworkNames) {
      expect(
        screen.getByRole("button", { name: new RegExp(shortCode) }),
      ).toBeInTheDocument();
    }
  });

  it("expands and collapses framework details when clicking a framework row", () => {
    render(<InstitutionalOverviewView data={OVERVIEW_MOCK_DATA} />);

    const naacRowButton = screen.getByRole("button", {
      name: /NAAC Accreditation/i,
    });
    expect(naacRowButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "NAAC framework details" }),
    ).not.toBeInTheDocument();

    fireEvent.click(naacRowButton);

    expect(naacRowButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "NAAC framework details",
    });
    expect(within(detailPanel).getByText("Shared Elements")).toBeInTheDocument();
    expect(within(detailPanel).getByText("57")).toBeInTheDocument();
    expect(within(detailPanel).getByText("Open Gaps")).toBeInTheDocument();
    expect(within(detailPanel).getByText("4")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("IQAC & Academic Affairs"),
    ).toBeInTheDocument();

    fireEvent.click(naacRowButton);

    expect(naacRowButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", { name: "NAAC framework details" }),
    ).not.toBeInTheDocument();
  });

  it("filters observations via severity filter pills in KeyObservationsCard", () => {
    render(<InstitutionalOverviewView data={OVERVIEW_MOCK_DATA} />);

    const filterGroup = screen.getByRole("group", {
      name: "Filter observations by severity",
    });

    const allBtn = within(filterGroup).getByRole("button", { name: "All" });
    const criticalBtn = within(filterGroup).getByRole("button", {
      name: "Critical",
    });
    const watchBtn = within(filterGroup).getByRole("button", { name: "Watch" });
    const verifiedBtn = within(filterGroup).getByRole("button", {
      name: "Verified",
    });

    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText("PhD faculty count shared live across NAAC, NIRF, ESG"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "ESG & Sustainability trails due to manual environmental data",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("6 evidence gaps in Criterion 3 unresolved past deadline"),
    ).toBeInTheDocument();

    fireEvent.click(criticalBtn);
    expect(criticalBtn).toHaveAttribute("aria-pressed", "true");
    expect(allBtn).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByText("6 evidence gaps in Criterion 3 unresolved past deadline"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "PhD faculty count shared live across NAAC, NIRF, ESG",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "ESG & Sustainability trails due to manual environmental data",
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(watchBtn);
    expect(watchBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText(
        "ESG & Sustainability trails due to manual environmental data",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "6 evidence gaps in Criterion 3 unresolved past deadline",
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(verifiedBtn);
    expect(verifiedBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText("PhD faculty count shared live across NAAC, NIRF, ESG"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(
        "ESG & Sustainability trails due to manual environmental data",
      ),
    ).not.toBeInTheDocument();

    fireEvent.click(allBtn);
    expect(allBtn).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByText("6 evidence gaps in Criterion 3 unresolved past deadline"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "ESG & Sustainability trails due to manual environmental data",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("PhD faculty count shared live across NAAC, NIRF, ESG"),
    ).toBeInTheDocument();
  });

  it("shows empty state and reset button when no observations match a selected severity", () => {
    render(
      <KeyObservationsCard
        observations={OVERVIEW_MOCK_DATA.keyObservations.filter(
          (obs) => obs.severity === "positive",
        )}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Critical" }));
    expect(
      screen.getByText("No observations match the selected filter."),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Show all observations" }),
    );
    expect(
      screen.getByText("PhD faculty count shared live across NAAC, NIRF, ESG"),
    ).toBeInTheDocument();
  });

  it("renders donut chart, center percentage, and legend items in DataConfidenceMixCard", () => {
    render(<InstitutionalOverviewView data={OVERVIEW_MOCK_DATA} />);

    expect(
      screen.getByRole("img", {
        name: "Data confidence distribution donut chart",
      }),
    ).toBeInTheDocument();

    const legend = screen.getByRole("list", {
      name: "Data confidence legend",
    });

    expect(within(legend).getByText("Verified — 71%")).toBeInTheDocument();
    expect(within(legend).getByText("144 elements")).toBeInTheDocument();

    expect(within(legend).getByText("Needs review — 18%")).toBeInTheDocument();
    expect(within(legend).getByText("37 elements")).toBeInTheDocument();

    expect(within(legend).getByText("Unverified — 11%")).toBeInTheDocument();
    expect(within(legend).getByText("22 elements")).toBeInTheDocument();

    const needsReviewLegendButton = within(legend).getByRole("button", {
      name: /Needs review/i,
    });
    fireEvent.click(needsReviewLegendButton);

    expect(screen.getByText("18%")).toBeInTheDocument();
  });
});
