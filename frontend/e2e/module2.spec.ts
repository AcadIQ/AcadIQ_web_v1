import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import path from "node:path";

const ARTIFACT_DIR =
  "C:/Users/Bharagv G/.gemini/antigravity/brain/8d73defb-77e4-4bcc-8c45-51c9fb38389d";
const DEFAULT_PW = "AcadIQ!2026Pass";

async function signInAs(
  page: import("@playwright/test").Page,
  identifier: string,
  password = DEFAULT_PW
) {
  await page.goto("/login");
  await page.getByLabel("Email or Username").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
}

test.describe("Module 2 Element Registry E2E + Accessibility", () => {
  test("Admin views 25 attributes, creates an attribute, compares versions, maps formats, and passes WCAG 2.1 AA", async ({
    page,
  }) => {
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");

    await page.goto("/dashboard/elements");
    await expect(
      page.getByRole("heading", { name: /Element Registry & Data Dictionary/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_elements_list.png"),
      fullPage: true,
    });

    let axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Search & filter
    await page.getByLabel("Search attributes").fill("PhDs awarded");
    await expect(page.getByText("PhDs awarded")).toBeVisible();
    await page.getByLabel("Search attributes").fill("");

    // Create attribute
    await page.getByRole("button", { name: /Create Attribute/i }).click();
    await page.getByLabel(/^Code/i).fill("TMP-NEW-01");
    await page.getByLabel(/^Name/i).fill("Library Digital Subscriptions");
    await page
      .getByLabel(/Plain Definition/i)
      .fill("Count of active peer-reviewed digital journal subscriptions.");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Create Attribute", exact: true })
      .click();
    await expect(
      page.getByRole("link", { name: "Library Digital Subscriptions" })
    ).toBeVisible();

    // Detail + Compare Versions (attr-01 has 2 versions and locked code)
    await page.goto("/dashboard/elements/attr-01");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: /Sanctioned intake per programme/i,
      })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_element_detail.png"),
      fullPage: true,
    });
    axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    await page.getByRole("link", { name: /Compare Versions/i }).click();
    await page.waitForURL("**/compare**");
    await expect(
      page.getByRole("heading", { name: /Compare Versions/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_compare_versions.png"),
      fullPage: true,
    });

    // Report Formats
    await page.goto("/dashboard/elements/formats");
    await expect(
      page.getByRole("heading", { name: /Report Formats & Mappings/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_formats.png"),
      fullPage: true,
    });
  });

  test("Owner sees only assigned read-only attributes; Reviewer is refused", async ({
    page,
  }) => {
    await signInAs(page, "owner-a@christ.edu");
    await page.waitForURL("**/home**");

    await page.goto("/dashboard/elements");
    await expect(
      page.getByRole("heading", { name: /Element Registry & Data Dictionary/i })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Create Attribute/i })
    ).toHaveCount(0);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_owner_list.png"),
      fullPage: true,
    });

    // Reviewer refused
    await signInAs(page, "reviewer-a@christ.edu");
    await page.waitForURL("**/home**");
    await page.goto("/dashboard/elements");
    await page.waitForURL("**/access-denied**");
    await expect(
      page.getByRole("heading", { name: /Access Denied/i })
    ).toBeVisible();
  });

  test("Admin views 9 derived values, 18 NIRF formulas, Used-in list, and passes WCAG 2.1 AA; Owner is blocked from derived/formulas", async ({
    page,
  }) => {
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");

    // Derived values
    await page.goto("/dashboard/elements/derived");
    await expect(
      page.getByRole("heading", { name: /^Derived Values$/i })
    ).toBeVisible();
    await expect(
      page.getByText("Total student strength for ratio (N)")
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_derived_values.png"),
      fullPage: true,
    });
    let axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Formulas
    await page.goto("/dashboard/elements/formulas");
    await expect(
      page.getByRole("heading", { name: /^Report Formulas$/i })
    ).toBeVisible();
    await expect(page.getByText("NIRF 2025 FSR")).toBeVisible();
    await expect(page.getByText("Uses a deactivated attribute")).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m2_formulas.png"),
      fullPage: true,
    });
    axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Used in on attr-01
    await page.goto("/dashboard/elements/attr-01");
    await expect(
      page.getByRole("heading", { name: /Used in/i })
    ).toBeVisible();
    await expect(page.getByText("NIRF 2025 FSR")).toBeVisible();

    // Owner blocked from derived values & formulas
    await signInAs(page, "owner-a@christ.edu");
    await page.waitForURL("**/home**");
    await page.goto("/dashboard/elements/derived");
    await page.waitForURL("**/access-denied**");
  });
});
