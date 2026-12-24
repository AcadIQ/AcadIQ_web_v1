import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assignOwnershipModule1,
  bulkUpdateUsersModule1,
  endOwnershipModule1,
  executeHandoverModule1,
  getMyProfileModule1,
  getUserDetailModule1,
  listOwnershipItemsModule1,
  listRoleWorkspaceItemsModule1,
  listUsersModule1,
  previewHandoverModule1,
  requestPasswordReset,
  resetPasswordWithToken,
  saveItemValueModule1,
  verifyItemValueModule1,
} from "@/lib/api/module1";
import { getDisplayReference } from "@/lib/api/request";
import * as supabaseClient from "@/lib/supabase/client";

const API = "http://localhost:8080/api/v1";

const ITEM = {
  id: "11111111-1111-4111-8111-111111111111",
  code: "2.4.2",
  title: "PhD faculty",
  framework: "NAAC",
  unit: "%",
  owner_id: "u-1",
  owner_name: "Asha Owner",
  deputy_id: null,
  deputy_name: null,
  start_date: "2026-06-01",
  end_date: null,
  open_tasks: 2,
  value_text: "78",
  evidence_note: "HR register",
  status: "submitted",
  verified: false,
  last_edited_by: "u-1",
  last_edited_at: "2026-12-01T10:00:00.123456Z",
};
const USER = {
  id: "u-1",
  full_name: "Asha Owner",
  username: null,
  email: "asha@example.edu",
  role: "owner",
  is_admin: false,
  active: true,
  must_change_password: false,
  temp_password_expires_at: null,
  invite_status: "accepted",
  invite_seq: 1,
  last_login_at: null,
  created_at: "2026-06-01T00:00:00Z",
  updated_at: "2026-06-01T00:00:00Z",
};
const SIGN_IN = {
  id: "s-1",
  at: "2026-12-01T10:00:00Z",
  ip: "203.0.113.7",
  method: "password",
  result: "delayed",
};

function reply(status: number, body?: unknown) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "X-Request-Id": "req-42" },
  });
}

describe("module1 API with a real backend", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  const fetchMock = vi.fn<typeof fetch>();
  const tokenMock = vi.fn<() => Promise<string | null>>();

  /** Method, URL and JSON body of the last request. */
  const lastRequest = () => {
    const [url, init] = fetchMock.mock.calls.at(-1)!;
    return {
      url: String(url),
      method: init?.method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
  };

  beforeEach(() => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    fetchMock.mockReset();
    tokenMock.mockReset().mockResolvedValue("jwt");
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockImplementation(
      tokenMock,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("lists, saves and verifies workspace items", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { items: [ITEM] }));
    const list = await listRoleWorkspaceItemsModule1();
    expect(list.data).toEqual([ITEM]);
    expect(lastRequest()).toMatchObject({
      url: `${API}/workspace/items`,
      method: "GET",
    });
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({
      Authorization: "Bearer jwt",
    });

    fetchMock.mockResolvedValueOnce(
      reply(200, { item: { ...ITEM, value_text: "80" } }),
    );
    const saved = await saveItemValueModule1(ITEM.id, "80", "New register");
    expect(saved.data?.value_text).toBe("80");
    expect(lastRequest()).toEqual({
      url: `${API}/workspace/items/${ITEM.id}`,
      method: "PUT",
      body: { value_text: "80", evidence_note: "New register" },
    });

    fetchMock.mockResolvedValueOnce(
      reply(200, { item: { ...ITEM, verified: true } }),
    );
    const verified = await verifyItemValueModule1(
      ITEM.id,
      list.data![0].last_edited_at,
    );
    expect(verified.data?.verified).toBe(true);
    // The timestamp goes back unchanged, microseconds included.
    expect(lastRequest()).toEqual({
      url: `${API}/workspace/items/${ITEM.id}/verify`,
      method: "POST",
      body: { seen_at: "2026-12-01T10:00:00.123456Z" },
    });
  });

  it("maps the profile and a user's detail", async () => {
    const body = { user: USER, owned_items: [ITEM], recent_sign_ins: [SIGN_IN] };
    fetchMock.mockResolvedValueOnce(reply(200, body));
    const profile = await getMyProfileModule1();
    expect(lastRequest().url).toBe(`${API}/profile/me`);
    expect(profile.data).toEqual({
      user: USER,
      ownedItems: [ITEM],
      recentSignIns: [SIGN_IN],
    });

    fetchMock.mockResolvedValueOnce(reply(200, body));
    await getUserDetailModule1("u-1");
    expect(lastRequest().url).toBe(`${API}/admin/users/u-1`);
  });

  it("lists, assigns and ends ownership", async () => {
    const person = {
      id: "u-1",
      full_name: "Asha Owner",
      email: "asha@example.edu",
      role: "owner",
      active: true,
    };
    fetchMock.mockResolvedValueOnce(
      reply(200, { items: [ITEM], people: [person] }),
    );
    const matrix = await listOwnershipItemsModule1({ unownedOnly: true });
    expect(lastRequest().url).toBe(`${API}/admin/ownership?unowned=true`);
    expect(matrix.data).toEqual({ items: [ITEM], users: [person] });

    fetchMock.mockResolvedValueOnce(reply(200, { updated_count: 2 }));
    const assigned = await assignOwnershipModule1({
      itemIds: ["a", "b"],
      ownerId: "u-1",
      deputyId: null,
      startDate: "2026-12-24",
      endDate: "",
    });
    expect(assigned.data).toEqual({ updatedCount: 2 });
    expect(lastRequest()).toEqual({
      url: `${API}/admin/ownership/assign`,
      method: "POST",
      body: {
        item_ids: ["a", "b"],
        owner_id: "u-1",
        deputy_id: null,
        start_date: "2026-12-24",
        end_date: null,
      },
    });

    fetchMock.mockResolvedValueOnce(
      reply(200, { item: { ...ITEM, owner_id: null, owner_name: null } }),
    );
    const ended = await endOwnershipModule1(ITEM.id);
    expect(lastRequest().url).toBe(`${API}/admin/ownership/${ITEM.id}/end`);
    expect(ended.data?.owner_id).toBeNull();
  });

  it("previews and runs a hand-over", async () => {
    const preview = {
      leaving_user_id: "u-1",
      leaving_user_name: "Asha",
      successor_user_id: "u-2",
      successor_user_name: "Bala",
      items: [ITEM],
      total_items: 1,
      total_open_tasks: 2,
    };
    fetchMock.mockResolvedValueOnce(reply(200, preview));
    expect((await previewHandoverModule1("u-1", "u-2")).data).toEqual(preview);
    expect(lastRequest()).toEqual({
      url: `${API}/admin/handover/preview`,
      method: "POST",
      body: { from_user_id: "u-1", to_user_id: "u-2" },
    });

    fetchMock.mockResolvedValueOnce(reply(200, { moved_items: 1 }));
    const done = await executeHandoverModule1({
      leavingUserId: "u-1",
      successorUserId: "u-2",
    });
    expect(done.data).toEqual({ movedItems: 1 });
    expect(lastRequest().url).toBe(`${API}/admin/handover/execute`);
  });

  it("sends user filters to the server and updates users in bulk", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { items: [USER] }));
    await listUsersModule1(50, "next", {
      query: " asha ",
      role: "owner",
      status: "pending",
    });
    const url = new URL(lastRequest().url);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: "50",
      cursor: "next",
      q: "asha",
      role: "owner",
      status: "pending",
    });

    fetchMock.mockResolvedValueOnce(reply(200, { updated: [USER, USER] }));
    const bulk = await bulkUpdateUsersModule1(["u-1", "u-2"], { active: false });
    expect(bulk.data).toEqual({ updatedCount: 2 });
    expect(lastRequest()).toEqual({
      url: `${API}/admin/users/bulk`,
      method: "PATCH",
      body: { user_ids: ["u-1", "u-2"], active: false },
    });
  });

  it("asks for a reset link with the Turnstile token and sets the new password", async () => {
    fetchMock.mockResolvedValueOnce(reply(202, { message: "neutral" }));
    expect((await requestPasswordReset("a@example.edu", "ts-1")).ok).toBe(true);
    expect(lastRequest()).toEqual({
      url: `${API}/auth/forgot-password`,
      method: "POST",
      body: { email: "a@example.edu", turnstile_token: "ts-1" },
    });

    fetchMock.mockResolvedValueOnce(reply(204));
    expect((await resetPasswordWithToken("tok", "a-long-password")).ok).toBe(true);
    expect(lastRequest()).toEqual({
      url: `${API}/auth/reset-password`,
      method: "POST",
      body: { token: "tok", new_password: "a-long-password" },
    });

    fetchMock.mockResolvedValueOnce(
      reply(400, {
        error: "weak_password",
        message: "too weak",
        reasons: ["common_password"],
      }),
    );
    expect(await resetPasswordWithToken("tok", "password1234")).toMatchObject({
      ok: false,
      status: 400,
      errorCode: "weak_password",
      reasons: ["common_password"],
    });
  });

  it("passes on server errors, and shows a reference only when it helps", async () => {
    const message =
      'Save refused: ownership for "PhD faculty" ended on 2026-12-01.';
    fetchMock.mockResolvedValueOnce(
      reply(403, { error: "ownership_expired", message }),
    );
    const expired = await saveItemValueModule1(ITEM.id, "80", "");
    expect(expired).toMatchObject({
      ok: false,
      status: 403,
      errorCode: "ownership_expired",
      error: message,
      referenceCode: "req-42",
    });
    expect(getDisplayReference(expired)).toBe("req-42");

    fetchMock.mockResolvedValueOnce(
      reply(409, { error: "overlapping_ownership", message: "Same person." }),
    );
    const conflict = await endOwnershipModule1(ITEM.id);
    expect(conflict.error).toBe("Same person.");
    expect(getDisplayReference(conflict)).toBeUndefined();
  });

  it("reports a wrong shape, a lost connection and a missing session", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { nope: true }));
    expect(await listRoleWorkspaceItemsModule1()).toMatchObject({
      ok: false,
      errorCode: "invalid_response",
      referenceCode: "req-42",
    });

    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await listRoleWorkspaceItemsModule1()).toMatchObject({
      ok: false,
      status: 0,
      errorCode: "network_error",
    });

    fetchMock.mockClear();
    tokenMock.mockResolvedValue(null);
    expect((await listRoleWorkspaceItemsModule1()).status).toBe(401);
    expect((await listUsersModule1(50)).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
