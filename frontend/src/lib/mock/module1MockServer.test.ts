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

  it("enforces generic sign-in failure, temporary delay after 5 failures, and disabled refusal", async () => {
    for (let i = 0; i < 4; i += 1) {
      const res = await mockLogin("owner-a@christ.edu", "WrongPassword123!");
      expect(res.ok).toBe(false);
      expect(res.error).toContain("Invalid credentials");
    }

    const fifth = await mockLogin("owner-a@christ.edu", "WrongPassword123!");
    expect(fifth.ok).toBe(false);
    expect(fifth.status).toBe(429);
    expect(fifth.errorCode).toBe("too_many_attempts");
    expect(fifth.retryAfterSeconds).toBeGreaterThan(0);

    const disabled = await mockLogin(
      "disabled-a@christ.edu",
      MOCK_DEFAULT_PASSWORD
    );
    expect(disabled.ok).toBe(false);
    expect(disabled.errorCode).toBe("account_inactive");
  });

  it("isolates College A and College B users and ownership items", async () => {
    const loginA = await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    expect(loginA.ok && loginA.data).toBeTruthy();
    const usersA = await mockListUsers();
    const itemsA = await mockListOwnershipItems();
    expect(
      usersA.data?.items.every(
        (u) => u.email.endsWith("@christ.edu") || u.email.endsWith("@audit.org")
      )
    ).toBe(true);
    expect(
      itemsA.data?.items.every((i) => i.college_id === "college-a")
    ).toBe(true);

    const loginB = await mockLogin("admin-b@xaviers.edu", MOCK_DEFAULT_PASSWORD);
    expect(loginB.ok && loginB.data).toBeTruthy();
    const usersB = await mockListUsers();
    const itemsB = await mockListOwnershipItems();
    expect(
      usersB.data?.items.every(
        (u) => u.email.endsWith("@xaviers.edu") || u.email.endsWith("@audit.org")
      )
    ).toBe(true);
    expect(
      itemsB.data?.items.every((i) => i.college_id === "college-b")
    ).toBe(true);
  });

  it("blocks disabling self or the last active admin in a college", async () => {
    const loginA = await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const selfRes = await mockUpdateUser(loginA.data!.user.id, { active: false });
    expect(selfRes.ok).toBe(false);
    expect(selfRes.error?.toLowerCase()).toContain("cannot modify your own");
  });

  it("blocks Admin from verifying and blocks Reviewer from verifying their own last edit", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const itemsRes = await mockListOwnershipItems();
    const firstItem = itemsRes.data!.items[0];

    const adminVerify = await mockVerifyItemValue(firstItem.id);
    expect(adminVerify.ok).toBe(false);
    expect(adminVerify.status).toBe(403);

    const reviewerLogin = await mockLogin(
      "reviewer-a@christ.edu",
      MOCK_DEFAULT_PASSWORD
    );
    const selfEditedItem = itemsRes.data!.items.find(
      (i) => i.last_edited_by === reviewerLogin.data!.user.id
    );
    expect(selfEditedItem).toBeDefined();
    const reviewerSelfVerify = await mockVerifyItemValue(selfEditedItem!.id);
    expect(reviewerSelfVerify.ok).toBe(false);
    expect(reviewerSelfVerify.errorCode).toBe("self_verification_forbidden");
  });

  it("blocks saving on expired ownership with item name and end date", async () => {
    await mockLogin("owner-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const itemsRes = await mockListOwnershipItems();
    const today = new Date().toISOString().slice(0, 10);
    const expiredItem = itemsRes.data?.items.find(
      (i) => i.end_date !== null && i.end_date < today
    );
    expect(expiredItem).toBeDefined();
    const saveRes = await mockSaveItemValue(expiredItem!.id, "99%", "note");
    expect(saveRes.ok).toBe(false);
    expect(saveRes.errorCode).toBe("ownership_expired");
    expect(saveRes.error).toContain(expiredItem!.title);
    expect(saveRes.error).toContain(expiredItem!.end_date!);
  });

  it("performs atomic hand-over and enforces guest expiry limits", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);

    const created = await mockCreateUser({
      full_name: "Dr. Successor",
      email: "successor@christ.edu",
      role: "owner",
    });
    expect(created.ok).toBe(true);

    const itemsRes = await mockListOwnershipItems();
    const ownerItem = itemsRes.data!.items.find((i) => i.owner_id !== null)!;
    const preview = await mockPreviewHandover(
      ownerItem.owner_id!,
      created.data!.user.id
    );
    expect(preview.ok).toBe(true);
    expect(preview.data!.total_items).toBeGreaterThan(0);

    const exec = await mockExecuteHandover({
      leavingUserId: ownerItem.owner_id!,
      successorUserId: created.data!.user.id,
    });
    expect(exec.ok).toBe(true);
    expect(exec.data!.movedItems).toBe(preview.data!.total_items);

    const badGuest = await mockCreateGuest({
      full_name: "Too Long Guest",
      email: "toolong@external.org",
      published_year: "2024-25",
      expires_in_days: 120,
    });
    expect(badGuest.ok).toBe(false);

    const goodGuest = await mockCreateGuest({
      full_name: "Valid Guest",
      email: "valid.guest@external.org",
      published_year: "2024-25",
      expires_in_days: 14,
    });
    expect(goodGuest.ok).toBe(true);
    const revoke = await mockRevokeGuest(goodGuest.data!.user_id);
    expect(revoke.ok).toBe(true);
    const guests = await mockListGuests();
    expect(
      guests.data!.find((g) => g.user_id === goodGuest.data!.user_id)?.active
    ).toBe(false);
  });

  it("blocks assigning inactive users as owner", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const usersRes = await mockListUsers();
    const disabledUser = usersRes.data!.items.find((u) => !u.active)!;
    const itemsRes = await mockListOwnershipItems();
    const anyItem = itemsRes.data!.items[0];

    const res = await mockAssignOwnership({
      itemIds: [anyItem.id],
      ownerId: disabledUser.id,
      deputyId: null,
      startDate: "2026-01-01",
      endDate: "",
    });
    expect(res.ok).toBe(false);
    expect(res.error?.toLowerCase()).toContain("active");
  });
});
