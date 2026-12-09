import { describe, expect, it } from "vitest";
import {
  PLATFORMS_MODULES,
  getModuleById,
  getModuleBySlug,
} from "@/data/modulesRegistry";

describe("PLATFORMS_MODULES registry", () => {
  it("contains exactly 15 modules", () => {
    expect(PLATFORMS_MODULES).toHaveLength(15);
  });

  it("assigns sequential codes '01' through '15' and matching IDs 1 through 15", () => {
    const expectedCodes = Array.from({ length: 15 }, (_, idx) =>
      String(idx + 1).padStart(2, "0"),
    );
    const expectedIds = Array.from({ length: 15 }, (_, idx) => idx + 1);

    expect(PLATFORMS_MODULES.map((mod) => mod.code)).toEqual(expectedCodes);
    expect(PLATFORMS_MODULES.map((mod) => mod.id)).toEqual(expectedIds);
  });

  it("points Module 01 (Institutional Overview) to '/dashboard'", () => {
    const moduleOne = PLATFORMS_MODULES[0];
    expect(moduleOne.id).toBe(1);
    expect(moduleOne.code).toBe("01");
    expect(moduleOne.title).toBe("Institutional Overview");
    expect(moduleOne.href).toBe("/dashboard");
  });

  it("resolves modules cleanly via getModuleById and getModuleBySlug", () => {
    expect(getModuleById(1)?.slug).toBe("institutional-overview");
    expect(getModuleById(15)?.code).toBe("15");
    expect(getModuleById(999)).toBeUndefined();

    expect(getModuleBySlug("accreditation-quality")?.code).toBe("02");
    expect(getModuleBySlug("non-existent-slug")).toBeUndefined();
  });
});
