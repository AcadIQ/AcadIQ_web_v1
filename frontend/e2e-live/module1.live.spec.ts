import { expect, test, type Locator, type Page } from "@playwright/test";
import path from "node:path";

const API = "http://127.0.0.1:8090";
const SHOTS = path.join(__dirname, "..", "test-results", "module1-live");
const OWNER = "olive@example.edu";
const OTHER = "peter@example.edu";
const OWNER_PW = "Quiet-Harbour-Lantern-42";
const OTHER_PW = "Amber-Falcon-Ridge-57";
const RESET_PW = "Silver-Meadow-Comet-83";

async function json<T>(url: string): Promise<T> {
  return (await (await fetch(API + url)).json()) as T;
}

async function mail(to: string) {
  return json<{ one_time_password: string; reset_link: string }>(
    `/__test/mail?to=${encodeURIComponent(to)}`,
  );
}

async function signIn(page: Page, email: string, password: string) {
  if (!page.url().includes("/login")) await page.goto("/login");
  await page.getByRole("textbox", { name: "Email or Username" }).fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .filter({ visible: true })
    .fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
}

async function signInAdmin(page: Page) {
  const admin = await json<{ email: string; password: string }>("/__test/admin");
  await signIn(page, admin.email, admin.password);
  await page.waitForURL("**/dashboard/admin**");
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: /Sign out/i }).first().click();
  await page.waitForURL(/:3105\/(login.*)?$/);
  await page.goto("/login");
}

/** Selects a person by name; the option text also shows their role. */
async function choose(select: Locator, name: string) {
  const option = select.locator("option", { hasText: name });
  await expect(option).toHaveCount(1);
  await select.selectOption((await option.getAttribute("value"))!);
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });

async function invite(page: Page, name: string, email: string) {
  await page.getByRole("button", { name: "Invite user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/Full name/i).fill(name);
  await dialog.getByLabel(/Email/i).fill(email);
  await dialog.locator('button[type="submit"]').click();
  await expect(page.getByText(`Invitation sent to ${email}`)).toBeVisible();
}

async function firstSignIn(page: Page, email: string, password: string) {
  const { one_time_password } = await mail(email);
  await signIn(page, email, one_time_password);
  const dialog = page.getByRole("dialog", { name: "Set your new password" });
  await expect(dialog).toBeVisible();
  await shot(page, "popup");
  await dialog.getByLabel("New Password", { exact: true }).fill(password);
  await dialog.getByLabel("Confirm Password", { exact: true }).fill(password);
  await dialog.getByRole("button", { name: "Update password" }).click();
  await page.waitForURL("**/home");
  await expect(page.getByRole("heading", { name: "Owner Home" })).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.describe("Module 1 on the real API", () => {
  let item = "";

  test("invite, one-time password, popup, home", async ({ page }) => {
    await signInAdmin(page);
    await page.getByRole("tab", { name: /Access & Users/ }).click();
    await invite(page, "Olive Owner", OWNER);
    await invite(page, "Peter Other", OTHER);
    await page.getByLabel(/search/i).first().fill("olive");
    await expect(page.getByRole("cell", { name: /Peter Other/ })).toHaveCount(0);
    await expect(page.getByText(OWNER).first()).toBeVisible();
    await shot(page, "users");
    await signOut(page);

    await firstSignIn(page, OWNER, OWNER_PW);
    await signOut(page);
    await firstSignIn(page, OTHER, OTHER_PW);
    await page.goto("/dashboard/admin/ownership");
    await page.waitForURL("**/access-denied**");
    await shot(page, "denied");
  });

  test("assign, save, verify, and a changed value is caught", async ({
    page,
    browser,
  }) => {
    await signInAdmin(page);
    await page.goto("/dashboard/admin/ownership");
    const select = page.getByLabel(/^Primary owner for /).first();
    await expect(select).toBeVisible();
    item = (await select.getAttribute("aria-label"))!.replace("Primary owner for ", "");
    await choose(select, "Olive Owner");
    const row = page.getByRole("row").filter({ hasText: item }).first();
    await expect(row.getByText("Assigned", { exact: true })).toBeVisible();
    await shot(page, "ownership");

    const ownerContext = await browser.newContext({ baseURL: "http://localhost:3105" });
    const owner = await ownerContext.newPage();
    await signIn(owner, OWNER, OWNER_PW);
    await owner.waitForURL("**/home");
    await expect(owner.getByLabel(/^Value for /)).toHaveCount(1);
    const save = async (value: string) => {
      await owner.getByLabel(`Value for ${item}`).fill(value);
      await owner.getByLabel(`Evidence note for ${item}`).fill("Register 7");
      await owner.getByRole("button", { name: `Save ${item}` }).click();
      await expect(owner.getByText(`Saved "${item}".`)).toBeVisible();
    };
    await save("41");

    await page.goto("/home");
    await expect(page.getByLabel(`Value for ${item}`)).toHaveValue("41");
    await owner.reload();
    await save("42");
    await page.getByRole("button", { name: `Verify ${item}` }).click();
    await expect(page.getByText(/changed after you opened it/).first()).toBeVisible();
    await expect(page.getByLabel(`Value for ${item}`)).toHaveValue("42");
    await shot(page, "value_changed");
    await page.getByRole("button", { name: `Verify ${item}` }).click();
    await expect(page.getByText(`Verified "${item}".`)).toBeVisible();
    await ownerContext.close();
  });

  test("hand-over moves the item", async ({ page }) => {
    await signInAdmin(page);
    await page.goto("/dashboard/admin/handover");
    await choose(page.getByLabel("Leaving user"), "Olive Owner");
    await choose(page.getByLabel("Successor user"), "Peter Other");
    await page.getByRole("button", { name: "Preview Hand-Over" }).click();
    await expect(page.getByText(item).first()).toBeVisible();
    await shot(page, "handover");
    await page.getByRole("button", { name: /Confirm & Execute/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Execute Hand-Over" }).click();
    await expect(page.getByRole("status").filter({ hasText: /item/i })).toBeVisible();
    await signOut(page);

    await signIn(page, OTHER, OTHER_PW);
    await page.waitForURL("**/home");
    await expect(page.getByLabel(`Value for ${item}`)).toHaveValue("42");
    await page.goto("/profile");
    await expect(page.getByText(OTHER).first()).toBeVisible();
    await expect(page.getByText(item).first()).toBeVisible();
    await shot(page, "profile");
  });

  test("a disabled person is signed out at the next request", async ({ page, browser }) => {
    const context = await browser.newContext({ baseURL: "http://localhost:3105" });
    const other = await context.newPage();
    await signIn(other, OTHER, OTHER_PW);
    await other.waitForURL("**/home");
    await expect(other.getByLabel(`Value for ${item}`)).toBeVisible();

    await signInAdmin(page);
    await page.getByRole("tab", { name: /Access & Users/ }).click();
    const row = page.getByRole("row").filter({ hasText: OTHER });
    await row.getByRole("button", { name: /Disable|Deactivate/i }).click();
    const confirm = page.getByRole("dialog");
    await confirm.getByRole("button", { name: /Disable|Deactivate/i }).click();
    await expect(row.getByText(/Disabled|Inactive/i).first()).toBeVisible();

    await other.goto("/profile");
    await expect(other.getByText(item)).toHaveCount(0);
    await expect(other).not.toHaveURL(/\/profile$/);
    await shot(other, "disabled");
    await context.close();
  });

  test("a forgotten password is reset through the emailed link", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.getByLabel(/Institutional Email/).fill(OWNER);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText(/If an active account matches that email/)).toBeVisible();
    await expect.poll(async () => (await mail(OWNER)).reset_link ?? "").toContain("#token=");
    await page.goto((await mail(OWNER)).reset_link);
    await expect(page).toHaveURL(/\/auth\/reset-password$/);
    await page.getByLabel(/^New Password/).fill(RESET_PW);
    await page.getByLabel(/^Confirm New Password/).fill(RESET_PW);
    await page.getByRole("button", { name: "Save new password" }).click();
    await page.waitForURL("**/login?notice=password_updated");
    await signIn(page, OWNER, OWNER_PW);
    await expect(page.getByText(/Email or password is incorrect/i)).toBeVisible();
    await signIn(page, OWNER, RESET_PW);
    await page.waitForURL("**/home");
  });
});
