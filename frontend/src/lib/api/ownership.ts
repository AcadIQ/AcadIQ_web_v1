import { apiRequest, type ApiResult } from "@/lib/api/request";
import type { AdminUserRecord, AppRole, InviteStatus } from "@/lib/api/users";

export interface OwnershipItemRecord {
  id: string;
  code: string;
  title: string;
  framework: string;
  unit?: string;
  owner_id: string | null;
  owner_name: string | null;
  deputy_id: string | null;
  deputy_name: string | null;
  start_date: string | null;
  end_date: string | null;
  open_tasks: number;
  value_text: string;
  evidence_note: string;
  status?: string;
  verified: boolean;
  last_edited_by: string | null;
  last_edited_at: string | null;
  /** Set by the mock server only. */
  college_id?: string;
}

export interface OwnershipPerson {
  id: string;
  full_name: string;
  email: string;
  role: AppRole;
  active: boolean;
}

export interface SignInEventRecord {
  id: string;
  at: string;
  ip: string;
  method: "password" | "magic_link";
  result: "success" | "failure" | "delayed";
}

export interface HandoverPreviewResult {
  leaving_user_id: string;
  leaving_user_name: string;
  successor_user_id: string;
  successor_user_name: string;
  items: OwnershipItemRecord[];
  total_items: number;
  total_open_tasks: number;
}

export interface OwnershipMatrix {
  items: OwnershipItemRecord[];
  users: OwnershipPerson[];
}

export interface UserDetail {
  user: AdminUserRecord;
  ownedItems: OwnershipItemRecord[];
  recentSignIns: SignInEventRecord[];
}

export interface AssignOwnershipInput {
  itemIds: string[];
  ownerId: string | null;
  deputyId: string | null;
  startDate: string;
  endDate: string;
}

type JsonObject = Record<string, unknown>;

function asObject(raw: unknown): JsonObject {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Expected an object");
  }
  return raw as JsonObject;
}

function asArray(raw: unknown): unknown[] {
  if (!Array.isArray(raw)) throw new Error("Expected a list");
  return raw;
}

function requiredText(obj: JsonObject, key: string): string {
  const value = obj[key];
  if (typeof value !== "string" || !value) throw new Error(`Missing ${key}`);
  return value;
}

function text(obj: JsonObject, key: string): string {
  const value = obj[key];
  return typeof value === "string" ? value : "";
}

function nullableText(obj: JsonObject, key: string): string | null {
  return text(obj, key) || null;
}

function requiredCount(obj: JsonObject, key: string): number {
  const value = obj[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Missing ${key}`);
  }
  return value;
}

export function parseOwnershipItem(raw: unknown): OwnershipItemRecord {
  const obj = asObject(raw);
  return {
    id: requiredText(obj, "id"),
    code: text(obj, "code"),
    title: requiredText(obj, "title"),
    framework: text(obj, "framework"),
    unit: text(obj, "unit"),
    owner_id: nullableText(obj, "owner_id"),
    owner_name: nullableText(obj, "owner_name"),
    deputy_id: nullableText(obj, "deputy_id"),
    deputy_name: nullableText(obj, "deputy_name"),
    start_date: nullableText(obj, "start_date"),
    end_date: nullableText(obj, "end_date"),
    open_tasks: typeof obj.open_tasks === "number" ? obj.open_tasks : 0,
    value_text: text(obj, "value_text"),
    evidence_note: text(obj, "evidence_note"),
    status: text(obj, "status"),
    verified: obj.verified === true,
    last_edited_by: nullableText(obj, "last_edited_by"),
    last_edited_at: nullableText(obj, "last_edited_at"),
  };
}

function parsePerson(raw: unknown): OwnershipPerson {
  const obj = asObject(raw);
  return {
    id: requiredText(obj, "id"),
    full_name: text(obj, "full_name"),
    email: text(obj, "email"),
    role: requiredText(obj, "role") as AppRole,
    active: obj.active === true,
  };
}

function parseSignIn(raw: unknown): SignInEventRecord {
  const obj = asObject(raw);
  const result = obj.result;
  return {
    id: requiredText(obj, "id"),
    at: requiredText(obj, "at"),
    ip: text(obj, "ip"),
    method: "password",
    result: result === "success" || result === "delayed" ? result : "failure",
  };
}

function parseUser(raw: unknown): AdminUserRecord {
  const obj = asObject(raw);
  const role = requiredText(obj, "role") as AppRole;
  return {
    id: requiredText(obj, "id"),
    full_name: text(obj, "full_name"),
    username: nullableText(obj, "username"),
    email: text(obj, "email"),
    role,
    is_admin: role === "admin",
    active: obj.active === true,
    must_change_password: obj.must_change_password === true,
    temp_password_expires_at: nullableText(obj, "temp_password_expires_at"),
    invite_status: (text(obj, "invite_status") || "pending") as InviteStatus,
    invite_seq: typeof obj.invite_seq === "number" ? obj.invite_seq : 0,
    last_login_at: nullableText(obj, "last_login_at"),
    created_at: text(obj, "created_at"),
    updated_at: text(obj, "updated_at"),
  };
}

function parseItemReply(raw: unknown): OwnershipItemRecord {
  return parseOwnershipItem(asObject(raw).item);
}

function parseUserDetail(raw: unknown): UserDetail {
  const obj = asObject(raw);
  return {
    user: parseUser(obj.user),
    ownedItems: asArray(obj.owned_items).map(parseOwnershipItem),
    recentSignIns: asArray(obj.recent_sign_ins).map(parseSignIn),
  };
}

export function fetchOwnership(
  accessToken: string | null,
  options: { unownedOnly?: boolean } = {},
): Promise<ApiResult<OwnershipMatrix>> {
  return apiRequest(
    `/api/v1/admin/ownership${options.unownedOnly ? "?unowned=true" : ""}`,
    {
      accessToken,
      parse: (raw) => {
        const obj = asObject(raw);
        return {
          items: asArray(obj.items).map(parseOwnershipItem),
          users: asArray(obj.people).map(parsePerson),
        };
      },
    },
  );
}

export function assignOwnership(
  accessToken: string | null,
  input: AssignOwnershipInput,
): Promise<ApiResult<{ updatedCount: number }>> {
  return apiRequest("/api/v1/admin/ownership/assign", {
    method: "POST",
    accessToken,
    body: {
      item_ids: input.itemIds,
      owner_id: input.ownerId || null,
      deputy_id: input.deputyId || null,
      start_date: input.startDate || null,
      end_date: input.endDate || null,
    },
    parse: (raw) => ({
      updatedCount: requiredCount(asObject(raw), "updated_count"),
    }),
  });
}

export function endOwnership(
  accessToken: string | null,
  itemId: string,
): Promise<ApiResult<OwnershipItemRecord>> {
  return apiRequest(
    `/api/v1/admin/ownership/${encodeURIComponent(itemId)}/end`,
    { method: "POST", accessToken, parse: parseItemReply },
  );
}

export function previewHandover(
  accessToken: string | null,
  fromUserId: string,
  toUserId: string,
): Promise<ApiResult<HandoverPreviewResult>> {
  return apiRequest("/api/v1/admin/handover/preview", {
    method: "POST",
    accessToken,
    body: { from_user_id: fromUserId, to_user_id: toUserId },
    parse: (raw) => {
      const obj = asObject(raw);
      return {
        leaving_user_id: requiredText(obj, "leaving_user_id"),
        leaving_user_name: text(obj, "leaving_user_name"),
        successor_user_id: requiredText(obj, "successor_user_id"),
        successor_user_name: text(obj, "successor_user_name"),
        items: asArray(obj.items).map(parseOwnershipItem),
        total_items: requiredCount(obj, "total_items"),
        total_open_tasks: requiredCount(obj, "total_open_tasks"),
      };
    },
  });
}

export function executeHandover(
  accessToken: string | null,
  fromUserId: string,
  toUserId: string,
): Promise<ApiResult<{ movedItems: number }>> {
  return apiRequest("/api/v1/admin/handover/execute", {
    method: "POST",
    accessToken,
    body: { from_user_id: fromUserId, to_user_id: toUserId },
    parse: (raw) => ({
      movedItems: requiredCount(asObject(raw), "moved_items"),
    }),
  });
}

export function fetchUserDetail(
  accessToken: string | null,
  userId: string,
): Promise<ApiResult<UserDetail>> {
  return apiRequest(`/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    accessToken,
    parse: parseUserDetail,
  });
}

export function fetchMyProfile(
  accessToken: string | null,
): Promise<ApiResult<UserDetail>> {
  return apiRequest("/api/v1/profile/me", {
    accessToken,
    parse: parseUserDetail,
  });
}

export function bulkUpdateUsers(
  accessToken: string | null,
  userIds: string[],
  patch: { role?: AppRole; active?: boolean },
): Promise<ApiResult<{ updatedCount: number }>> {
  return apiRequest("/api/v1/admin/users/bulk", {
    method: "PATCH",
    accessToken,
    body: { user_ids: userIds, ...patch },
    parse: (raw) => ({
      updatedCount: asArray(asObject(raw).updated).length,
    }),
  });
}

export function fetchWorkspaceItems(
  accessToken: string | null,
): Promise<ApiResult<OwnershipItemRecord[]>> {
  return apiRequest("/api/v1/workspace/items", {
    accessToken,
    parse: (raw) => asArray(asObject(raw).items).map(parseOwnershipItem),
  });
}

export function saveWorkspaceValue(
  accessToken: string | null,
  itemId: string,
  valueText: string,
  evidenceNote: string,
): Promise<ApiResult<OwnershipItemRecord>> {
  return apiRequest(`/api/v1/workspace/items/${encodeURIComponent(itemId)}`, {
    method: "PUT",
    accessToken,
    body: { value_text: valueText, evidence_note: evidenceNote },
    parse: parseItemReply,
  });
}

/**
 * `seenAt` is the item's `last_edited_at` exactly as received. Never pass it
 * through Date: that drops microseconds and the server would refuse it.
 */
export function verifyWorkspaceValue(
  accessToken: string | null,
  itemId: string,
  seenAt: string | null,
): Promise<ApiResult<OwnershipItemRecord>> {
  return apiRequest(
    `/api/v1/workspace/items/${encodeURIComponent(itemId)}/verify`,
    {
      method: "POST",
      accessToken,
      body: { seen_at: seenAt },
      parse: parseItemReply,
    },
  );
}
