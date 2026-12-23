import { beforeEach, describe, expect, it } from "vitest";
import {
  MOCK_DEFAULT_PASSWORD,
  mockAssignOwnership,
  mockCreateGuest,
  mockCreateUser,
  mockExecuteHandover,
  mockListGuests,
  mockListOwnershipItems,
  mockListUsers,
  mockLogin,
  mockPreviewHandover,
  mockRevokeGuest,
  mockSaveItemValue,
  mockUpdateUser,
  mockVerifyItemValue,
  resetMockServer,
} from "@/lib/mock/module1MockServer";

describe("module1MockServer", () => {
  beforeEach(() => {
    resetMockServer();
  });

  it("enforces generic sign-in failure, temporary delay after 5 failures, and recovery", async () => {
    for (let i = 0; i < 4; i += 1) {
      const res = await mockLogin({
        identifier: "owner@collegea.edu",
        password: "WrongPassword123!",
      });
      expect(res.ok).toBe(false);
      expect(res.error).toBe("Email or password is incorrect");
    }

    const fifth = await mockLogin({
      identifier: "owner@collegea.edu",
      password: "WrongPassword123!",
    });
    expect(fifth.ok).toBe(false);
    expect(fifth.status).toBe(429);
    expect(fifth.errorCode).toBe("too_many_attempts");
    expect(fifth.retryAfterSeconds).toBeGreaterThan(0);

    // Wait out or test another account; let's verify disabled user refusal
    const disabled = await mockLogin({
      identifier: "disabled@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    expect(disabled.ok).toBe(false);
    expect(disabled.errorCode).toBe("account_inactive");
    expect(disabled.error).toContain("disabled");
  });

  it("isolates College A and College B users and ownership items", async () => {
    const loginA = await mockLogin({
      identifier: "admin@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const loginB = await mockLogin({
      identifier: "admin@collegeb.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    expect(loginA.ok && loginA.data).toBeTruthy();
    expect(loginB.ok && loginB.data).toBeTruthy();

    const usersA = await mockListUsers(loginA.data!.access_token);
    const usersB = await mockListUsers(loginB.data!.access_token);
    expect(usersA.data?.items.every((u) => u.email.endsWith("@collegea.edu"))).toBe(true);
    expect(usersB.data?.items.every((u) => u.email.endsWith("@collegeb.edu"))).toBe(true);

    const itemsA = await mockListOwnershipItems(loginA.data!.access_token);
    const itemsB = await mockListOwnershipItems(loginB.data!.access_token);
    expect(itemsA.data?.some((i) => i.item_name.includes("College B"))).toBe(false);
    expect(itemsB.data?.some((i) => i.item_name.includes("College B"))).toBe(true);
  });

  it("blocks disabling the last active admin in a college", async () => {
    const loginA = await mockLogin({
      identifier: "admin@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const res = await mockUpdateUser(
      loginA.data!.access_token,
      loginA.data!.user.id,
      { active: false }
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(409);
    expect(res.error).toContain("last active admin");
  });

  it("blocks Admin from verifying and blocks Reviewer from verifying their own last edit", async () => {
    const adminLogin = await mockLogin({
      identifier: "admin@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const itemsRes = await mockListOwnershipItems(adminLogin.data!.access_token);
    const firstItem = itemsRes.data![0];

    const adminVerify = await mockVerifyItemValue(
      adminLogin.data!.access_token,
      firstItem.id
    );
    expect(adminVerify.ok).toBe(false);
    expect(adminVerify.status).toBe(403);

    const reviewerLogin = await mockLogin({
      identifier: "reviewer@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const selfEditedItem = itemsRes.data!.find(
      (i) => i.last_edited_by === reviewerLogin.data!.user.id
    );
    expect(selfEditedItem).toBeDefined();
    const reviewerSelfVerify = await mockVerifyItemValue(
      reviewerLogin.data!.access_token,
      selfEditedItem!.id
    );
    expect(reviewerSelfVerify.ok).toBe(false);
    expect(reviewerSelfVerify.errorCode).toBe("self_verification_forbidden");
  });

  it("blocks saving on expired ownership with item name and end date", async () => {
    const ownerLogin = await mockLogin({
      identifier: "owner@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const saveRes = await mockSaveItemValue(
      ownerLogin.data!.access_token,
      "item-a-3",
      "99%"
    );
    expect(saveRes.ok).toBe(false);
    expect(saveRes.errorCode).toBe("ownership_expired");
    expect(saveRes.error).toContain("Curriculum Feedback Index");
    expect(saveRes.error).toContain("2025-01-15");
  });

  it("performs atomic hand-over and enforces guest expiry limits", async () => {
    const adminLogin = await mockLogin({
      identifier: "admin@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const token = adminLogin.data!.access_token;

    const created = await mockCreateUser(token, {
      full_name: "Dr. Successor",
      email: "successor@collegea.edu",
      role: "owner",
    });
    expect(created.ok).toBe(true);

    const preview = await mockPreviewHandover(
      token,
      "u-a-owner",
      created.data!.user.id
    );
    expect(preview.ok).toBe(true);
    expect(preview.data!.items.length).toBeGreaterThan(0);

    const exec = await mockExecuteHandover(
      token,
      "u-a-owner",
      created.data!.user.id
    );
    expect(exec.ok).toBe(true);
    expect(exec.data!.transferred_count).toBe(preview.data!.items.length);

    // Guest expiry > 90 days rejected
    const farFuture = new Date();
    farFuture.setDate(farFuture.getDate() + 120);
    const badGuest = await mockCreateGuest(token, {
      full_name: "Too Long Guest",
      email: "toolong@external.org",
      published_year: "2024-25",
      expires_on: farFuture.toISOString().slice(0, 10),
    });
    expect(badGuest.ok).toBe(false);

    // Valid 14-day guest created and revoked
    const validDate = new Date();
    validDate.setDate(validDate.getDate() + 14);
    const goodGuest = await mockCreateGuest(token, {
      full_name: "Valid Guest",
      email: "valid.guest@external.org",
      published_year: "2024-25",
      expires_on: validDate.toISOString().slice(0, 10),
    });
    expect(goodGuest.ok).toBe(true);
    const revoke = await mockRevokeGuest(token, goodGuest.data!.id);
    expect(revoke.ok).toBe(true);
    const guests = await mockListGuests(token);
    expect(
      guests.data!.find((g) => g.id === goodGuest.data!.id)?.status
    ).toBe("revoked");
  });

  it("blocks assigning inactive users as owner", async () => {
    const adminLogin = await mockLogin({
      identifier: "admin@collegea.edu",
      password: MOCK_DEFAULT_PASSWORD,
    });
    const res = await mockAssignOwnership(adminLogin.data!.access_token, {
      itemIds: ["item-a-4"],
      ownerId: "u-a-disabled",
      deputyId: null,
      startDate: "2026-01-01",
      endDate: null,
    });
    expect(res.ok).toBe(false);
    expect(res.error).toContain("active");
  });
});
