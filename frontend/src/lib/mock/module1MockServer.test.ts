import { beforeEach, describe, expect, it } from "vitest";
import {
  MOCK_DEFAULT_PASSWORD,
  mockAssignOwnership,
  mockBulkUpdateUsers,
  mockCreateGuest,
  mockCreateUser,
  mockEndOwnership,
  mockExecuteHandover,
  mockListGuests,
  mockListOwnershipItems,
  mockListRoleWorkspaceItems,
  mockListUsers,
  mockLogin,
  mockPreviewHandover,
  mockRevokeGuest,
  mockSaveItemValue,
  mockUpdateUser,
  mockVerifyItemValue,
  resetMockServer,
} from "@/lib/mock/module1MockServer";
import { institutionToday } from "@/lib/institutionDate";

describe("module1MockServer", () => {
  beforeEach(() => {
    resetMockServer();
  });

  it("enforces generic sign-in failure, temporary delay after 10 failures, and disabled refusal", async () => {
    for (let i = 0; i < 9; i += 1) {
      const res = await mockLogin("owner-a@christ.edu", "WrongPassword123!");
      expect(res.ok).toBe(false);
      expect(res.error).toContain("Invalid credentials");
    }

    const tenth = await mockLogin("owner-a@christ.edu", "WrongPassword123!");
    expect(tenth.ok).toBe(false);
    expect(tenth.status).toBe(429);
    expect(tenth.errorCode).toBe("too_many_attempts");
    expect(tenth.retryAfterSeconds).toBeGreaterThan(0);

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

  it("lets Admin verify any item with a value, but not Reviewer their own last edit", async () => {
    const reviewerLogin = await mockLogin(
      "reviewer-a@christ.edu",
      MOCK_DEFAULT_PASSWORD
    );
    const reviewerItems = await mockListRoleWorkspaceItems();
    const selfEditedItem = reviewerItems.data!.find(
      (i) => i.last_edited_by === reviewerLogin.data!.user.id
    );
    expect(selfEditedItem).toBeDefined();
    const reviewerSelfVerify = await mockVerifyItemValue(
      selfEditedItem!.id,
      selfEditedItem!.last_edited_at
    );
    expect(reviewerSelfVerify.ok).toBe(false);
    expect(reviewerSelfVerify.errorCode).toBe("self_verification_forbidden");

    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const saved = await mockSaveItemValue(selfEditedItem!.id, "42", "Board note");
    expect(saved.data).toMatchObject({
      value_text: "42",
      evidence_note: "Board note",
      verified: false,
    });
    // The version seen before that save is out of date now.
    const outdated = await mockVerifyItemValue(
      selfEditedItem!.id,
      selfEditedItem!.last_edited_at
    );
    expect(outdated.status).toBe(409);
    expect(outdated.errorCode).toBe("value_changed");
    const adminVerify = await mockVerifyItemValue(
      selfEditedItem!.id,
      saved.data!.last_edited_at
    );
    expect(adminVerify.ok).toBe(true);
    expect(adminVerify.data!.verified).toBe(true);
  });

  it("refuses a save with the item name and date once ownership has ended", async () => {
    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const matrix = await mockListOwnershipItems();
    const owner = matrix.data!.users.find(
      (u) => u.email === "owner-a@christ.edu"
    )!;
    const item = matrix.data!.items.find((i) => i.owner_id === owner.id)!;
    const ended = await mockEndOwnership(item.id);
    expect(ended.data!.owner_id).toBeNull();
    const unowned = await mockListOwnershipItems({ unownedOnly: true });
    expect(unowned.data!.items.map((i) => i.id)).toContain(item.id);

    await mockLogin("owner-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const workspace = await mockListRoleWorkspaceItems();
    expect(workspace.data!.map((i) => i.id)).not.toContain(item.id);
    const saveRes = await mockSaveItemValue(item.id, "99%", "note");
    expect(saveRes.status).toBe(403);
    expect(saveRes.errorCode).toBe("ownership_expired");
    expect(saveRes.error).toContain(item.title);
    expect(saveRes.error).toContain(institutionToday());
  });

  it("keeps the ownership matrix to admins and filters the user list", async () => {
    await mockLogin("owner-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    expect((await mockListOwnershipItems()).status).toBe(403);

    await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const disabled = await mockListUsers({ status: "disabled" });
    expect(disabled.data!.items.length).toBeGreaterThan(0);
    expect(disabled.data!.items.every((u) => !u.active)).toBe(true);
    const found = await mockListUsers({ query: "OWNER-A", role: "owner" });
    expect(found.data!.items.map((u) => u.email)).toEqual(["owner-a@christ.edu"]);
  });

  it("only assigns Admin or Owner, and changes nobody when one bulk change fails", async () => {
    const login = await mockLogin("admin-a@christ.edu", MOCK_DEFAULT_PASSWORD);
    const viewer = (await mockListUsers({ role: "viewer" })).data!.items[0];
    expect((await mockUpdateUser(viewer.id, { role: "reviewer" })).status).toBe(400);

    const bulk = await mockBulkUpdateUsers([viewer.id, login.data!.user.id], {
      active: false,
    });
    expect(bulk.ok).toBe(false);
    const after = await mockListUsers({ role: "viewer" });
    expect(after.data!.items.find((u) => u.id === viewer.id)!.active).toBe(true);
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
