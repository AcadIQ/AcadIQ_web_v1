import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { RankingIntelligenceView } from "@/components/dashboard/ranking/RankingIntelligenceView";
import {
  COMPOSITE_CONTRIBUTION,
  NIRF_PILLARS,
  RANKING_INSIGHTS,
} from "@/data/rankingMock";
import {
  clearStoredControlState,
  createDefaultControlState,
  writeStoredControlState,
} from "@/lib/admin/controlStore";

describe("RankingIntelligenceView", () => {
  beforeEach(() => {
    clearStoredControlState();
  });
  it("renders all 4 KPI cards with expected labels and values", () => {
    render(<RankingIntelligenceView />);

    const kpiSection = screen.getByRole("region", {
      name: "Ranking intelligence key performance indicators",
    });

    expect(
      within(kpiSection).getByText("NIRF Composite Score"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getByText("82.4")).toBeInTheDocument();

    expect(
      within(kpiSection).getByText("Pillars On Track"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getByText("2")).toBeInTheDocument();

    expect(
      within(kpiSection).getByText("Peer Percentile"),
    ).toBeInTheDocument();
    expect(
      within(kpiSection).getByText("Perception Score"),
    ).toBeInTheDocument();
    expect(within(kpiSection).getAllByText("74")).toHaveLength(2);
  });

  it("renders all 5 NIRF pillars with weights and readiness percentages", () => {
    render(<RankingIntelligenceView />);

    const pillarsSection = screen.getByRole("region", {
      name: "NIRF Pillar Readiness — 2025 Methodology",
    });

    const expectedPillars = [
      {
        name: "Teaching, Learning & Resources",
        weight: "30%",
        readiness: "88%",
      },
      {
        name: "Research & Professional Practice",
        weight: "30%",
        readiness: "76%",
      },
      {
        name: "Graduation Outcomes",
        weight: "20%",
        readiness: "91%",
      },
      {
        name: "Outreach & Inclusivity",
        weight: "10%",
        readiness: "79%",
      },
      {
        name: "Perception",
        weight: "10%",
        readiness: "74%",
      },
    ];

    expect(NIRF_PILLARS).toHaveLength(5);

    for (const { name, weight, readiness } of expectedPillars) {
      const rowButton = within(pillarsSection).getByRole("button", {
        name: new RegExp(name, "i"),
      });
      expect(rowButton).toBeInTheDocument();
      expect(within(rowButton).getByText(weight)).toBeInTheDocument();
      expect(within(rowButton).getByText(readiness)).toBeInTheDocument();
    }
  });

  it("expands a pillar detail region on click and collapses it on second click", () => {
    render(<RankingIntelligenceView />);

    const pillarButton = screen.getByRole("button", {
      name: /Research & Professional Practice/i,
    });
    expect(pillarButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", {
        name: "RP Research & Professional Practice details",
      }),
    ).not.toBeInTheDocument();

    fireEvent.click(pillarButton);

    expect(pillarButton).toHaveAttribute("aria-expanded", "true");
    const detailPanel = screen.getByRole("region", {
      name: "RP Research & Professional Practice details",
    });
    expect(within(detailPanel).getByText("Owning Unit")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Office of Research"),
    ).toBeInTheDocument();
    expect(within(detailPanel).getByText("Key Metric")).toBeInTheDocument();
    expect(
      within(detailPanel).getByText("Scopus/WoS & granted patents sync"),
    ).toBeInTheDocument();

    fireEvent.click(pillarButton);

    expect(pillarButton).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("region", {
        name: "RP Research & Professional Practice details",
      }),
    ).not.toBeInTheDocument();
  });

  it("renders all 3 Ranking Insights and the Composite Score Contribution donut + legend", () => {
    render(<RankingIntelligenceView />);

    const insightsSection = screen.getByRole("region", {
      name: "Ranking intelligence insights",
    });
    const insightItems = within(insightsSection).getAllByRole("listitem");
    expect(insightItems).toHaveLength(3);

    for (const insight of RANKING_INSIGHTS) {
      expect(
        within(insightsSection).getByText(insight.message),
      ).toBeInTheDocument();
    }

    const contributionSection = screen.getByRole("region", {
      name: "Composite contribution breakdown",
    });
    expect(
      within(contributionSection).getByRole("group", {
        name: "Composite contribution donut chart",
      }),
    ).toBeInTheDocument();

    const legend = within(contributionSection).getByRole("list", {
      name: "Composite contribution legend",
    });
    const expectedLegend = [
      { label: "TLR + Grad. Outcomes", pct: "50%" },
      { label: "Research + Outreach", pct: "40%" },
      { label: "Perception", pct: "10%" },
    ];

    expect(COMPOSITE_CONTRIBUTION).toHaveLength(3);
    expect(within(legend).getAllByRole("listitem")).toHaveLength(3);

    for (const { label, pct } of expectedLegend) {
      const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const legendButton = within(legend).getByRole("button", {
        name: new RegExp(escapedLabel, "i"),
      });
      expect(legendButton).toBeInTheDocument();
      expect(within(legendButton).getByText(pct)).toBeInTheDocument();
    }
  });

  it("syncs updated Module 03 pillar percentage from stored control state", () => {
    const state = createDefaultControlState();
    state.ranking.pillars = state.ranking.pillars.map((pillar, idx) =>
      idx === 0 ? { ...pillar, readinessPct: 93 } : pillar,
    );
    writeStoredControlState(state);

    render(<RankingIntelligenceView />);

    const pillarsSection = screen.getByRole("region", {
      name: "NIRF Pillar Readiness — 2025 Methodology",
    });
    const tlrButton = within(pillarsSection).getByRole("button", {
      name: /Teaching, Learning & Resources/i,
    });
    expect(within(tlrButton).getByText("93%")).toBeInTheDocument();
  });
});
