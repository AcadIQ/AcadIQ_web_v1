import { describe, expect, it } from "vitest";
import { OVERVIEW_MOCK_DATA } from "@/data/overviewMock";
import { deriveReadinessStatus } from "@/lib/api/overview";

describe("OVERVIEW_MOCK_DATA invariants", () => {
  it("contains exactly 5 KPI metrics", () => {
    expect(OVERVIEW_MOCK_DATA.kpis).toHaveLength(5);
  });

  it("contains exactly 5 framework readiness items with consistent status derivation", () => {
    expect(OVERVIEW_MOCK_DATA.frameworkReadiness).toHaveLength(5);

    for (const framework of OVERVIEW_MOCK_DATA.frameworkReadiness) {
      expect(framework.status).toBe(deriveReadinessStatus(framework.scorePct));
    }
  });

  it("has dataConfidenceMix segment percentages summing to 100%", () => {
    const totalPct = OVERVIEW_MOCK_DATA.dataConfidenceMix.reduce(
      (sum, segment) => sum + segment.percentage,
      0,
    );
    expect(totalPct).toBe(100);
  });
});
