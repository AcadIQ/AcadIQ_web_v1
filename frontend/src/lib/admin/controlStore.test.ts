import { describe, expect, it, beforeEach } from "vitest";
import {
  CONTROL_STORAGE_KEY,
  clearStoredControlState,
  createDefaultControlState,
  normalizeConfidenceMix,
  readStoredControlState,
  recomputeDerivedKpis,
  writeStoredControlState,
} from "@/lib/admin/controlStore";

describe("controlStore", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("builds a complete default state with 15 modules, 5 gates, 7 connectors, and 8 domain owners", () => {
    const defaults = createDefaultControlState();

    expect(defaults.modules).toHaveLength(15);
    expect(defaults.modules[0].status).toBe("live");
    expect(defaults.validationGates).toHaveLength(5);
    expect(defaults.connectors).toHaveLength(7);
    expect(defaults.domainOwners).toHaveLength(8);
  });

  it("normalizes confidence mix segment percentages to sum to 100%", () => {
    const defaults = createDefaultControlState();
    const updated = defaults.overview.dataConfidenceMix.map((seg) =>
      seg.id === "verified" ? { ...seg, elementCount: 300 } : seg,
    );

    const normalized = normalizeConfidenceMix(updated);
    const total = normalized.reduce((sum, s) => sum + s.percentage, 0);
    expect(total).toBe(100);
    expect(normalized.find((s) => s.id === "verified")?.percentage).toBeGreaterThan(80);
  });

  it("recomputes derived KPIs from framework scores, gaps, and verified confidence", () => {
    const defaults = createDefaultControlState();
    const overview = {
      ...defaults.overview,
      frameworkReadiness: defaults.overview.frameworkReadiness.map((fw) => ({
        ...fw,
        scorePct: 90,
        openGapsCount: 2,
      })),
    };

    const kpis = recomputeDerivedKpis(overview);
    expect(kpis.find((k) => k.id === "overall-readiness")?.value).toBe(90);
    expect(kpis.find((k) => k.id === "open-gaps")?.value).toBe(10);
    expect(kpis.find((k) => k.id === "data-confidence")?.value).toBe("71%");
  });

  it("persists, reads, and clears control state in localStorage", () => {
    const defaults = createDefaultControlState();
    defaults.overview.reportingCycle = "AY 2026–27 · Q1";

    writeStoredControlState(defaults);
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).not.toBeNull();

    const loaded = readStoredControlState();
    expect(loaded?.overview.reportingCycle).toBe("AY 2026–27 · Q1");

    clearStoredControlState();
    expect(readStoredControlState()).toBeNull();
  });
});
