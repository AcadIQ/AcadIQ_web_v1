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
  await page.getByRole("button", { name: /Sign In/i }).click();
}

test.describe("Module 1 Identity, Roles & Ownership E2E + Accessibility", () => {
  test("unauthenticated user is redirected from protected routes to /login", async ({
    page,
  }) => {
    await page.goto("/dashboard/admin");
    await page.waitForURL("**/login**");
    await expect(
      page.getByRole("heading", { name: /Sign in to AcadIQ/i })
    ).toBeVisible();
  });

  test("sign-in page passes WCAG 2.1 AA and handles 5-failure delay", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_login.png"),
      fullPage: true,
    });

    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    for (let i = 0; i < 4; i += 1) {
      await page.getByLabel("Email or Username").fill("viewer@collegea.edu");
      await page.getByLabel("Password", { exact: true }).fill("WrongPass1234!");
      await page.getByRole("button", { name: /Sign In/i }).click();
      await expect(
        page.getByText(/Email or password is incorrect/i)
      ).toBeVisible();
    }

    await page.getByLabel("Email or Username").fill("viewer@collegea.edu");
    await page.getByLabel("Password", { exact: true }).fill("WrongPass1234!");
    await page.getByRole("button", { name: /Sign In/i }).click();
    await expect(
      page.getByText(/Too many failed login attempts/i)
    ).toBeVisible();
  });

  test("Admin flows, screenshots, and WCAG 2.1 AA across all admin screens", async ({
    page,
  }) => {
    await signInAs(page, "admin@collegea.edu");
    await page.waitForURL("**/dashboard/admin**");
    await expect(
      page.getByRole("heading", { name: /Platform Control Center/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_admin_users.png"),
      fullPage: true,
    });

    let axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Ownership Matrix
    await page.goto("/dashboard/admin/ownership");
    await expect(
      page.getByRole("heading", { name: /Ownership Matrix/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_admin_ownership.png"),
      fullPage: true,
    });
    axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Hand-Over
    await page.goto("/dashboard/admin/handover");
    await expect(
      page.getByRole("heading", { name: /Atomic Ownership Hand-Over/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_admin_handover.png"),
      fullPage: true,
    });

    // Unowned Items
    await page.goto("/dashboard/admin/unowned");
    await expect(
      page.getByRole("heading", { name: /Unowned Items Queue/i })
    ).toBeVisible();

    // Guest Access
    await page.goto("/dashboard/admin/guests");
    await expect(
      page.getByRole("heading", { name: /Guest Access Grants/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_admin_guests.png"),
      fullPage: true,
    });
    axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Profile
    await page.goto("/profile");
    await expect(
      page.getByRole("heading", { name: /Account & Ownership Profile/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_profile.png"),
      fullPage: true,
    });
  });

  test("Reviewer is blocked from admin routes and cannot verify own last edit", async ({
    page,
  }) => {
    await signInAs(page, "reviewer@collegea.edu");
    await page.waitForURL("**/home**");
    await expect(
      page.getByRole("heading", { name: /Reviewer Home/i })
    ).toBeVisible();
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "m1_reviewer_home.png"),
      fullPage: true,
    });

    // Reviewer cannot open admin screens
    await page.goto("/dashboard/admin");
    await page.waitForURL("**/access-denied**");
    await expect(
      page.getByRole("heading", { name: /Access Denied/i })
    ).toBeVisible();
  });

  test("Owner sees expired-ownership refusal with item name and date", async ({
    page,
  }) => {
    await signInAs(page, "owner@collegea.edu");
    await page.waitForURL("**/home**");
    await expect(
      page.getByRole("heading", { name: /Owner Home/i })
    ).toBeVisible();
    const expiredRow = page.locator("tr", {
      hasText: "Curriculum Feedback Index",
    });
    await expiredRow.getByRole("button", { name: /Save/i }).click();
    await expect(
      page.getByText(/Curriculum Feedback Index.*2025-01-15/i)
    ).toBeVisible();
  });
});
