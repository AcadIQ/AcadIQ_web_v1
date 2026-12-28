import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

// Runs against the built-in mock (see playwright.config.ts). The folder is git-ignored.
const ARTIFACT_DIR = path.join(__dirname, "..", "test-results", "module1-screens");
const DEFAULT_PW = "AcadIQ!2026Pass";
const NEW_PW = "Quiet-Harbour-Lantern-42";
const PHD_ITEM = "Full-time Faculty with PhD Qualification";
const SESSION_KEY = "acadiq_m1_mock_session_v1";

async function fillSignIn(page: Page, identifier: string, password: string) {
  await page.getByRole("textbox", { name: "Email or Username" }).fill(identifier);
  await page
    .getByLabel("Password", { exact: true })
    .filter({ visible: true })
    .fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
}

async function signInAs(page: Page, identifier: string, password = DEFAULT_PW) {
  await page.goto("/login");
  await fillSignIn(page, identifier, password);
}

async function screenshot(page: Page, name: string) {
  await page.screenshot({
    path: path.join(ARTIFACT_DIR, `${name}.png`),
    fullPage: true,
  });
}

async function expectAccessible(page: Page) {
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
}

/** Next.js adds its own empty role="alert" element, so match on text. */
const alertWith = (page: Page, text: string | RegExp) =>
  page.getByRole("alert").filter({ hasText: text });

test.describe("Module 1: identity, roles and ownership", () => {
  test("a signed-out person is sent to sign in, then back to the page", async ({
    page,
  }) => {
    await page.goto("/dashboard/admin/ownership");
    await page.waitForURL("**/sign-in-required?next=%2Fdashboard%2Fadmin%2Fownership");
    await expect(page.getByRole("heading", { name: "Sign in required" })).toBeVisible();
    await expectAccessible(page);
    // By keyboard alone.
    await page.getByRole("link", { name: "Sign in" }).press("Enter");
    await page.waitForURL("**/login?next=%2Fdashboard%2Fadmin%2Fownership");
    await fillSignIn(page, "admin-a@christ.edu", DEFAULT_PW);
    await page.waitForURL("**/dashboard/admin/ownership");
    await expect(
      page.getByRole("heading", { name: "Ownership Matrix" }),
    ).toBeVisible();
  });

  test("an unknown address says the page was not found", async ({ page }) => {
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expectAccessible(page);
  });

  test("sign-in page is accessible and slows down after 10 failures", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: /Sign in to AcadIQ/i }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /one-time/i })).toHaveCount(0);
    await screenshot(page, "login");
    await expectAccessible(page);

    for (let i = 0; i < 9; i += 1) {
      await fillSignIn(page, "viewer-a@christ.edu", "WrongPass1234!");
      await expect(
        page.getByText(/Email or password is incorrect/i),
      ).toBeVisible();
    }
    await fillSignIn(page, "viewer-a@christ.edu", "WrongPass1234!");
    await expect(page.getByText(/Too many failed login attempts/i)).toBeVisible();
  });

  test("admin screens open, are accessible, and do not link to guests", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");
    for (const [url, heading, name] of [
      ["/dashboard/admin", /Platform Control Center/i, "admin_control_center"],
      ["/dashboard/admin/ownership", "Ownership Matrix", "admin_ownership"],
      ["/dashboard/admin/unowned", "Unowned Items Queue", "admin_unowned"],
      ["/dashboard/admin/handover", "Atomic Ownership Hand-Over", "admin_handover"],
      ["/dashboard/admin/users/u-a-owner", /./, "admin_user_detail"],
      ["/home", "Admin Home", "admin_home"],
      ["/profile", "Account & Ownership Profile", "profile"],
    ] as const) {
      await page.goto(url);
      await expect(
        page.getByRole("heading", { name: heading }).first(),
      ).toBeVisible();
      // The hand-over page has no table until a preview is requested.
      const content = url.endsWith("/handover")
        ? page.getByLabel("Leaving user")
        : page.getByRole("table").first();
      await expect(content).toBeVisible();
      await expect(page.getByRole("link", { name: /guest/i })).toHaveCount(0);
      await screenshot(page, name);
      await expectAccessible(page);
    }
  });

  test("admin can invite only admins and owners", async ({ page }) => {
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");
    await page.getByRole("button", { name: "Invite user" }).click();
    const role = page.getByRole("dialog").getByRole("combobox");
    await expect(role).toHaveValue("owner");
    await expect(role.getByRole("option")).toHaveText(["Admin", "Owner"]);
    await screenshot(page, "admin_invite");
  });

  test("admin can verify a value they entered", async ({ page }) => {
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");
    await page.goto("/home");
    await page.getByLabel(`Value for ${PHD_ITEM}`).fill("320 (52%)");
    await page.getByRole("button", { name: `Save ${PHD_ITEM}` }).click();
    await expect(page.getByText(`Saved "${PHD_ITEM}".`)).toBeVisible();
    await page.getByRole("button", { name: `Verify ${PHD_ITEM}` }).click();
    await expect(page.getByText(`Verified "${PHD_ITEM}".`)).toBeVisible();
  });

  test("admin can assign, end and hand over ownership", async ({ page }) => {
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");
    await page.goto("/dashboard/admin/ownership");
    const row = page.getByRole("row").filter({ hasText: PHD_ITEM });
    await row.getByRole("button", { name: "End ownership" }).click();
    await screenshot(page, "admin_end_ownership");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /End/ })
      .click();
    await expect(row.getByText("Unowned")).toBeVisible();
    await page
      .getByLabel(`Primary owner for ${PHD_ITEM}`)
      .selectOption("u-a-owner");
    await expect(row.getByText("Assigned", { exact: true })).toBeVisible();

    // Client-side link: the mock keeps its data in memory.
    await page.getByRole("link", { name: /Hand-?over/i }).first().click();
    await page.getByLabel("Leaving user").selectOption("u-a-owner");
    await page.getByLabel("Successor user").selectOption("u-a-admin");
    await page.getByRole("button", { name: "Preview Hand-Over" }).click();
    await page.getByRole("button", { name: /Confirm & Execute/ }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Execute Hand-Over" })
      .click();
    await expect(page.getByRole("status").filter({ hasText: /item/i })).toBeVisible();
  });

  test("a new user sets a password in a popup, then lands on their home", async ({
    page,
  }) => {
    await signInAs(page, "admin-a@christ.edu");
    await page.waitForURL("**/dashboard/admin**");
    await page.getByRole("button", { name: "Invite user" }).click();
    const invite = page.getByRole("dialog");
    await invite.getByLabel(/Full name/i).fill("New Owner");
    await invite.getByLabel(/Email/i).fill("new-owner@christ.edu");
    await invite.locator('button[type="submit"]').click();
    await expect(
      page.getByText("Invitation sent to new-owner@christ.edu"),
    ).toBeVisible();

    await page.getByRole("button", { name: /Sign out/i }).first().click();
    await page.waitForURL("**/login**");
    await fillSignIn(page, "new-owner@christ.edu", DEFAULT_PW);
    const dialog = page.getByRole("dialog", { name: "Set your new password" });
    await expect(dialog).toBeVisible();
    await screenshot(page, "password_popup");
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("New Password", { exact: true }).fill(NEW_PW);
    await dialog.getByLabel("Confirm Password", { exact: true }).fill(NEW_PW);
    await dialog.getByRole("button", { name: "Update password" }).click();
    await page.waitForURL("**/home");
    await expect(page.getByRole("heading", { name: "Owner Home" })).toBeVisible();
  });

  test("a forgotten password can be reset, and the token leaves the address", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.getByLabel(/Institutional Email/).fill("owner-a@christ.edu");
    await screenshot(page, "forgot_password");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(
      page.getByText(/If an active account matches that email/),
    ).toBeVisible();
    await page.getByRole("link", { name: "Open Reset Password Page" }).click();
    await expect(page).toHaveURL(/\/auth\/reset-password$/);

    await page.getByLabel(/^New Password/).fill(NEW_PW);
    await page.getByLabel(/^Confirm New Password/).fill(NEW_PW);
    await screenshot(page, "reset_password");
    await expectAccessible(page);
    await page.getByRole("button", { name: "Save new password" }).click();
    await page.waitForURL("**/login?notice=password_updated");
    await fillSignIn(page, "owner-a@christ.edu", NEW_PW);
    await page.waitForURL("**/home");
  });

  test("a full page load of a reset link also hides the token", async ({
    page,
  }) => {
    await page.goto("/auth/reset-password#token=not-a-real-token");
    await expect(page).toHaveURL(/\/auth\/reset-password$/);
    await page.getByLabel(/^New Password/).fill(NEW_PW);
    await page.getByLabel(/^Confirm New Password/).fill(NEW_PW);
    await page.getByRole("button", { name: "Save new password" }).click();
    await expect(alertWith(page, /not valid or has expired/)).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Ask for a new link" }),
    ).toBeVisible();
  });

  test("a non-admin cannot open admin pages and gets a link home", async ({
    page,
  }) => {
    await signInAs(page, "reviewer-a@christ.edu");
    await page.waitForURL("**/home");
    await expect(
      page.getByRole("heading", { name: "Reviewer Home" }),
    ).toBeVisible();
    await page.goto("/dashboard/admin");
    await page.waitForURL("**/access-denied**");
    await expect(
      page.getByRole("heading", { name: "Access Denied" }),
    ).toBeVisible();
    await screenshot(page, "access_denied");
    await page.getByRole("link", { name: "Go to my home" }).click();
    await page.waitForURL("**/home");
  });

  test("owner saves a value with an evidence note", async ({ page }) => {
    await signInAs(page, "owner-a@christ.edu");
    await page.waitForURL("**/home");
    await page.getByLabel(`Value for ${PHD_ITEM}`).fill("330 (53%)");
    await page.getByLabel(`Evidence note for ${PHD_ITEM}`).fill("HR list, Dec 2026");
    await page.getByRole("button", { name: `Save ${PHD_ITEM}` }).click();
    await expect(page.getByText(`Saved "${PHD_ITEM}".`)).toBeVisible();
    await expect(page.getByLabel(`Evidence note for ${PHD_ITEM}`)).toHaveValue(
      "HR list, Dec 2026",
    );
    await screenshot(page, "owner_home");
    await expectAccessible(page);
  });

  test("a save after ownership ended is refused and keeps the text", async ({
    page,
  }) => {
    await signInAs(page, "owner-a@christ.edu");
    await page.waitForURL("**/home");
    // Keep the mock session alive past the end of the ownership (60 days away).
    await page.evaluate((key) => {
      const session = JSON.parse(localStorage.getItem(key)!);
      session.expiresAt = "2099-01-01T00:00:00Z";
      localStorage.setItem(key, JSON.stringify(session));
    }, SESSION_KEY);
    await page.reload();
    const value = page.getByLabel(`Value for ${PHD_ITEM}`);
    await value.fill("340 (54%)");
    await page.clock.setFixedTime(Date.now() + 62 * 24 * 60 * 60 * 1000);
    await page.getByRole("button", { name: `Save ${PHD_ITEM}` }).click();
    await expect(
      alertWith(page, /Save refused: ownership for .* ended on \d{4}-\d{2}-\d{2}/),
    ).toBeVisible();
    await expect(value).toHaveValue("340 (54%)");
    await screenshot(page, "ownership_ended");
  });

  test("when the session ends during a save, the text comes back after sign-in", async ({
    page,
  }) => {
    await signInAs(page, "owner-a@christ.edu");
    await page.waitForURL("**/home");
    const value = page.getByLabel(`Value for ${PHD_ITEM}`);
    await value.fill("350 (55%)");
    await page.clock.setFixedTime(Date.now() + 25 * 60 * 60 * 1000);
    await page.getByRole("button", { name: `Save ${PHD_ITEM}` }).click();
    await page.waitForURL("**/session-expired?next=%2Fhome");
    await expect(page.getByRole("heading", { name: "Session expired" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, "session_ended");
    await page.getByRole("link", { name: "Sign in again" }).click();
    await page.waitForURL("**/login?next=%2Fhome");
    await fillSignIn(page, "owner-a@christ.edu", DEFAULT_PW);
    await page.waitForURL("**/home");
    await expect(page.getByText("Unsaved changes restored")).toBeVisible();
    await expect(
      page.getByLabel(`Value for ${PHD_ITEM}`).filter({ visible: true }),
    ).toHaveValue("350 (55%)");
    await screenshot(page, "draft_restored");
  });
});
