import { beforeEach, describe, expect, it } from "vitest";
import {
  MOCK_DEFAULT_PASSWORD,
  mockLogin,
  resetMockServer,
} from "@/lib/mock/module1MockServer";
import {
  mockCompareAttributeVersions,
  mockCreateAttribute,
  mockCreateAttributeVersion,
  mockCreateFormat,
  mockDeactivateAttribute,
  mockGetAttributeDetail,
  mockListAttributes,
  mockSaveFormatMappings,
  mockUpdateAttribute,
  resetModule2MockServer,
} from "@/lib/mock/module2MockServer";

describe("module2MockServer", () => {
  beforeEach(() => {
    resetMockServer();
    resetModule2MockServer();
  });

  it("seeds 25 attributes with NIRF 2025, NAAC unconfirmed version/metric, unowned, deactivated, locked-code, and 2-version examples", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const listRes = await mockListAttributes();
    expect(listRes.ok).toBe(true);
    expect(listRes.data!.items.length).toBe(25);
    expect(
      listRes.data!.formats.map((f) => f.label)
    ).toEqual(["NIRF 2025", "NAAC (version not confirmed)"]);

    expect(listRes.data!.items.some((a) => a.owners.length === 0)).toBe(true);
    expect(listRes.data!.items.some((a) => !a.active)).toBe(true);
    expect(listRes.data!.items.some((a) => a.has_values)).toBe(true);
    expect(listRes.data!.items.some((a) => a.versions.length >= 2)).toBe(true);

    const naacMapping = listRes.data!.items[0].mappings.find(
      (m) => m.format_id === "fmt-naac-unconfirmed"
    );
    expect(naacMapping?.note).toBe("metric number not confirmed");
  });

  it("refuses reviewer, viewer, and guest roles; scopes owner to assigned attributes and read-only", async () => {
    for (const email of [
      "reviewer-a@christ.edu",
      "viewer-a@christ.edu",
      "guest-a@audit.org",
    ]) {
      await mockLogin(email, MOCK_DEFAULT_PASSWORD);
      const res = await mockListAttributes();
      expect(res.ok).toBe(false);
      expect(res.status).toBe(403);
    }

    await mockLogin("owner-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const ownerList = await mockListAttributes();
    expect(ownerList.ok).toBe(true);
    expect(ownerList.data!.items.length).toBeGreaterThan(0);
    expect(ownerList.data!.items.length).toBeLessThan(25);
    expect(
      ownerList.data!.items.every((a) =>
        a.owners.some((o) => o.user_id === "u-a-owner")
      )
    ).toBe(true);

    const createAttempt = await mockCreateAttribute({
      code: "OWN-01",
      title: "Owner attempt",
      plain_definition: "Should fail",
      group: "Students",
      unit: "number",
      value_type: "number",
      allowed_range: ">= 0",
      time_rule: "one_year",
      source: "college",
      evidence_required: true,
    });
    expect(createAttempt.ok).toBe(false);
    expect(createAttempt.status).toBe(403);
  });

  it("enforces unique codes, locks code when values exist, versions without rewriting older versions, and deactivates without deleting", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);

    const dup = await mockCreateAttribute({
      code: "TMP-STU-01",
      title: "Duplicate",
      plain_definition: "Dup",
      group: "Students",
      unit: "number",
      value_type: "number",
      allowed_range: ">= 0",
      time_rule: "one_year",
      source: "college",
      evidence_required: true,
    });
    expect(dup.ok).toBe(false);
    expect(dup.status).toBe(409);
    expect(dup.errorCode).toBe("duplicate_code");

    const lockedUpdate = await mockUpdateAttribute("attr-01", {
      code: "NEW-CODE",
    });
    expect(lockedUpdate.ok).toBe(false);
    expect(lockedUpdate.errorCode).toBe("code_locked");

    const created = await mockCreateAttribute({
      code: "NEW-ATTR-01",
      title: "New Custom Attribute",
      plain_definition: "Initial def",
      group: "Institution",
      unit: "text",
      value_type: "text",
      allowed_range: "Non-empty",
      time_rule: "one_year",
      source: "college",
      evidence_required: false,
    });
    expect(created.ok).toBe(true);
    expect(created.data!.owners).toEqual([]);

    const versioned = await mockCreateAttributeVersion(created.data!.id, {
      plain_definition: "Updated v2 def",
      change_note: "Clarified scope",
    });
    expect(versioned.ok).toBe(true);
    expect(versioned.data!.versions.length).toBe(2);
    expect(versioned.data!.versions[0].plain_definition).toBe("Initial def");
    expect(versioned.data!.versions[1].plain_definition).toBe("Updated v2 def");

    const cmp = await mockCompareAttributeVersions(created.data!.id, 1, 2);
    expect(cmp.ok).toBe(true);
    expect(
      cmp.data!.diffs.find((d) => d.field === "plain_definition")?.status
    ).toBe("changed");

    const deact = await mockDeactivateAttribute(created.data!.id);
    expect(deact.ok).toBe(true);
    expect(deact.data!.active).toBe(false);
    const detailAfter = await mockGetAttributeDetail(created.data!.id);
    expect(detailAfter.ok).toBe(true);
  });

  it("adds a new report format and saves mappings without altering attribute definitions", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const fmt = await mockCreateFormat({ name: "QS Asia", version: "2026" });
    expect(fmt.ok).toBe(true);

    const save = await mockSaveFormatMappings(fmt.data!.id, [
      { attribute_id: "attr-01", mapped_code: "QS-1.1" },
    ]);
    expect(save.ok).toBe(true);

    const detail = await mockGetAttributeDetail("attr-01");
    expect(
      detail.data!.mappings.find((m) => m.format_id === fmt.data!.id)
        ?.mapped_code
    ).toBe("QS-1.1");
    expect(detail.data!.title).toBe("Sanctioned intake per programme");
  });
});
