import { fireEvent, render, screen } from "@testing-library/react";
import { FileSpreadsheet, ShieldCheck } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { Card } from "@/components/ui/Card";
import { ChartTableToggle } from "@/components/ui/ChartTableToggle";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { KpiCard } from "@/components/ui/KpiCard";
import { SkeletonCard } from "@/components/ui/SkeletonCard";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";

describe("Card", () => {
  it("renders children with full perimeter border and zero one-sided border-l classes", () => {
    const { container } = render(
      <Card accentColor="primary" data-testid="card-root">
        <span>Institutional Snapshot</span>
      </Card>,
    );

    const card = screen.getByTestId("card-root");
    expect(card).toHaveTextContent("Institutional Snapshot");
    expect(card.className).toContain("border");
    expect(card.className).not.toMatch(/\bborder-l-/);
    expect(container.firstElementChild).toBe(card);
  });

  it("supports all accentColor variants without breaking", () => {
    const { rerender } = render(
      <Card accentColor="none" data-testid="accent-card">
        Content
      </Card>,
    );
    expect(screen.getByTestId("accent-card").className).toContain("border-[#E2E8F0]");

    rerender(
      <Card accentColor="blue" data-testid="accent-card">
        Content
      </Card>,
    );
    expect(screen.getByTestId("accent-card").className).toContain("border-[#154CB3]/25");

    rerender(
      <Card accentColor="gold" data-testid="accent-card">
        Content
      </Card>,
    );
    expect(screen.getByTestId("accent-card").className).toContain("border-[#FFBA09]/55");
  });
});

describe("KpiCard", () => {
  it("renders label, tabular-nums value, unit, trend, subtext, and icon", () => {
    render(
      <KpiCard
        label="Overall Readiness"
        value={84.5}
        unit="%"
        trend={{ direction: "up", text: "+3.2% vs last cycle" }}
        subtext="6 active frameworks"
        accent="primary"
        icon={<ShieldCheck className="h-4 w-4" />}
      />,
    );

    expect(screen.getByText("Overall Readiness")).toBeInTheDocument();
    const valueEl = screen.getByText("84.5");
    expect(valueEl.className).toContain("tabular-nums");
    expect(screen.getByText("%").className).toContain("tabular-nums");
    expect(screen.getByText("+3.2% vs last cycle")).toBeInTheDocument();
    expect(screen.getByText("6 active frameworks").className).toContain("tabular-nums");
  });

  it("renders gold attention pill for gold accent trends", () => {
    render(
      <KpiCard
        label="Pending Review"
        value={14}
        trend={{ direction: "flat", text: "14 awaiting verification" }}
        accent="gold"
      />,
    );

    const trendText = screen.getByText("14 awaiting verification");
    expect(trendText.parentElement?.className).toContain("bg-[#FFBA09]/20");
  });
});

describe("StatusBadge", () => {
  it("renders default labels for every BadgeTone", () => {
    const cases: Array<[BadgeTone, string]> = [
      ["on_track", "On Track"],
      ["watch", "Watch"],
      ["at_risk", "At Risk"],
      ["growing", "Growing"],
      ["stable", "Stable"],
      ["declining", "Declining"],
      ["improving", "Improving"],
    ];

    render(
      <div>
        {cases.map(([tone]) => (
          <StatusBadge key={tone} status={tone} />
        ))}
      </div>,
    );

    for (const [, expectedLabel] of cases) {
      expect(screen.getByText(expectedLabel)).toBeInTheDocument();
    }
  });

  it("supports custom label override with tabular-nums", () => {
    render(<StatusBadge status="on_track" label="82% Verified" />);
    const badge = screen.getByText("82% Verified");
    expect(badge.className).toContain("tabular-nums");
  });
});

describe("EmptyState", () => {
  it("renders heading, subtitle, optional lucide-react icon, and action button", () => {
    const handleAction = vi.fn();

    render(
      <EmptyState
        title="No submissions recorded yet"
        description="Submit your first verified institutional metric to start tracking framework readiness."
        icon={FileSpreadsheet}
        actionLabel="Create submission"
        onAction={handleAction}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "No submissions recorded yet" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Submit your first verified institutional metric to start tracking framework readiness.",
      ),
    ).toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Create submission" });
    fireEvent.click(button);
    expect(handleAction).toHaveBeenCalledTimes(1);
  });

  it("omits action button when onAction is not supplied and supports ReactNode icon", () => {
    render(
      <EmptyState
        title="No matching records"
        subtitle="Adjust your framework or status filters."
        icon={<FileSpreadsheet data-testid="custom-icon" className="h-5 w-5" />}
      />,
    );

    expect(screen.getByTestId("custom-icon")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("SkeletonCard", () => {
  it("renders accessible status container with aria-busy across kpi, panel, and table variants", () => {
    const { rerender } = render(<SkeletonCard variant="kpi" />);
    const kpiStatus = screen.getByRole("status", { name: "Loading metric" });
    expect(kpiStatus).toHaveAttribute("aria-busy", "true");

    rerender(<SkeletonCard variant="panel" label="Loading institutional overview" />);
    const panelStatus = screen.getByRole("status", {
      name: "Loading institutional overview",
    });
    expect(panelStatus).toHaveAttribute("aria-busy", "true");

    rerender(<SkeletonCard variant="table" rows={3} label="Loading submissions" />);
    const tableStatus = screen.getByRole("status", {
      name: "Loading submissions",
    });
    expect(tableStatus).toHaveAttribute("aria-busy", "true");
  });
});

describe("ChartTableToggle", () => {
  it("reflects active mode via aria-pressed and switches modes on click and arrow keys", () => {
    const onChange = vi.fn();

    render(<ChartTableToggle mode="chart" onChange={onChange} />);

    const chartBtn = screen.getByRole("button", { name: "Chart" });
    const tableBtn = screen.getByRole("button", { name: "Table" });

    expect(chartBtn).toHaveAttribute("aria-pressed", "true");
    expect(tableBtn).toHaveAttribute("aria-pressed", "false");
    expect(chartBtn.className).toContain("bg-[#011F7B]");

    fireEvent.click(tableBtn);
    expect(onChange).toHaveBeenCalledWith("table");

    fireEvent.keyDown(chartBtn, { key: "ArrowRight" });
    expect(onChange).toHaveBeenCalledWith("table");

    fireEvent.keyDown(tableBtn, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenCalledWith("chart");
  });
});

describe("ErrorBanner", () => {
  it("renders role=alert with message, optional title, and functional Retry button", () => {
    const onRetry = vi.fn();

    render(
      <ErrorBanner
        title="Unable to load institutional overview"
        message="The server returned HTTP 503."
        onRetry={onRetry}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Unable to load institutional overview");
    expect(alert).toHaveTextContent("The server returned HTTP 503.");

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("disables Retry button and updates label when retrying is true", () => {
    const onRetry = vi.fn();

    render(
      <ErrorBanner
        message="Connection interrupted."
        onRetry={onRetry}
        retrying
      />,
    );

    const retryBtn = screen.getByRole("button", { name: "Retrying..." });
    expect(retryBtn).toBeDisabled();
  });
});
