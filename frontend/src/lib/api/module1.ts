import {
  changePasswordWithApi,
  fetchAuthMe,
  loginWithApi,
  type AuthMeResponse,
  type LoginInput,
  type LoginResponse,
} from "@/lib/api/auth";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  createAdminUser,
  listAdminUsers,
  resendAdminUserInvite,
  updateAdminUser,
  type AdminUserRecord,
  type CreateAdminUserInput,
  type CreateAdminUserResponse,
  type ListAdminUsersResponse,
  type ResendInviteResponse,
  type UpdateAdminUserInput,
} from "@/lib/api/users";
import {
  IS_MOCK_ENABLED,
  mockAssignOwnership,
  mockBulkUpdateUsers,
  mockChangePassword,
  mockCreateGuest,
  mockCreateUser,
  mockEndOwnership,
  mockExecuteHandover,
  mockGetMe,
  mockGetProfile,
  mockGetUserDetail,
  mockListGuests,
  mockListOwnershipItems,
  mockListPublishedYears,
  mockListRoleWorkspaceItems,
  mockListUsers,
  mockLogin,
  mockLogout,
  mockPreviewHandover,
  mockRequestMagicLink,
  mockRequestPasswordReset,
  mockResendInvite,
  mockResetPassword,
  mockRevokeGuest,
  mockSaveItemValue,
  mockUpdateUser,
  mockVerifyItemValue,
  mockVerifyMagicLink,
  type GuestGrantRecord,
  type HandoverPreviewResult,
  type MockApiResponse,
  type OwnershipItemRecord,
  type SignInEventRecord,
} from "@/lib/mock/module1MockServer";
import { getSupabaseAccessToken, signOutSupabaseSession } from "@/lib/supabase/client";

export type {
  GuestGrantRecord,
  HandoverPreviewResult,
  OwnershipItemRecord,
  SignInEventRecord,
};

export function isUsingMockBackend(): boolean {
  return (
    IS_MOCK_ENABLED &&
    !getApiBaseUrl() &&
    (process.env.NODE_ENV === "development" ||
      process.env.NEXT_PUBLIC_ENABLE_MOCK === "true")
  );
}

function unconfiguredResponse<T>(): MockApiResponse<T> {
  return {
    ok: false,
    status: 503,
    errorCode: "service_unavailable",
    error: "Service is unavailable in this environment.",
  };
}

export async function signInModule1(
  input: LoginInput,
): Promise<MockApiResponse<LoginResponse>> {
  if (getApiBaseUrl()) {
    const res = await loginWithApi(input);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 200 : 400),
      data: res.data,
      error: res.error,
      errorCode: res.errorCode,
      retryAfterSeconds: res.retryAfterSeconds,
      reasons: res.reasons,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockLogin(input.identifier, input.password);
}

export async function requestMagicLink(email: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<{ message: string; devToken?: string }>();
  return mockRequestMagicLink(email);
}

export async function verifyMagicLink(token: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<LoginResponse>();
  return mockVerifyMagicLink(token);
}

export async function requestPasswordReset(email: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<{ message: string; devToken?: string }>();
  return mockRequestPasswordReset(email);
}

export async function resetPasswordWithToken(token: string, newPassword: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<{ message: string }>();
  return mockResetPassword(token, newPassword);
}

export async function changePasswordModule1(
  accessToken: string,
  newPassword: string,
) {
  if (getApiBaseUrl()) {
    const res = await changePasswordWithApi(accessToken, newPassword);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 204 : 400),
      error: res.error,
      errorCode: res.errorCode,
      reasons: res.reasons,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse<void>();
  return mockChangePassword(newPassword);
}

export async function signOutModule1(): Promise<MockApiResponse<void>> {
  if (getApiBaseUrl()) {
    await signOutSupabaseSession();
    return { ok: true, status: 204 };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse<void>();
  return mockLogout();
}

export async function getMeModule1(
  accessToken?: string,
): Promise<MockApiResponse<AuthMeResponse>> {
  if (getApiBaseUrl()) {
    const token = accessToken ?? (await getSupabaseAccessToken());
    if (!token) {
      return { ok: false, status: 401, errorCode: "unauthorized", error: "Sign in required." };
    }
    const res = await fetchAuthMe(token);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 200 : 403),
      data: res.data,
      error: res.error,
      errorCode: res.errorCode,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockGetMe();
}

export async function getMyProfileModule1() {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) {
    return unconfiguredResponse<{
      user: AdminUserRecord;
      collegeName: string;
      guestPublishedYear?: string;
      guestExpiresAt?: string | null;
      recentSignIns: SignInEventRecord[];
    }>();
  }
  return mockGetProfile();
}

export async function listUsersModule1(
  limit?: number,
  cursor?: string,
): Promise<MockApiResponse<ListAdminUsersResponse>> {
  if (getApiBaseUrl()) {
    const token = (await getSupabaseAccessToken()) ?? "";
    const res = cursor
      ? await listAdminUsers(token, limit, cursor)
      : await listAdminUsers(token, limit);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 200 : 400),
      data: res.data,
      error: res.error,
      errorCode: res.errorCode,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockListUsers();
}

export async function getUserDetailModule1(userId: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) {
    return unconfiguredResponse<{
      user: AdminUserRecord;
      ownedItems: OwnershipItemRecord[];
      recentSignIns: SignInEventRecord[];
    }>();
  }
  return mockGetUserDetail(userId);
}

export async function createUserModule1(
  input: CreateAdminUserInput,
): Promise<MockApiResponse<CreateAdminUserResponse>> {
  if (getApiBaseUrl()) {
    const token = (await getSupabaseAccessToken()) ?? "";
    const res = await createAdminUser(token, input);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 201 : 400),
      data: res.data,
      error: res.error,
      errorCode: res.errorCode,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockCreateUser(input);
}

export async function updateUserModule1(
  userId: string,
  patch: UpdateAdminUserInput,
): Promise<MockApiResponse<AdminUserRecord>> {
  if (getApiBaseUrl()) {
    const token = (await getSupabaseAccessToken()) ?? "";
    const res = await updateAdminUser(token, userId, patch);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 200 : 400),
      data: res.data,
      error: res.error,
      errorCode: res.errorCode,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockUpdateUser(userId, patch);
}

export async function bulkUpdateUsersModule1(
  userIds: string[],
  patch: { role?: AdminUserRecord["role"]; active?: boolean },
) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<{ updatedCount: number }>();
  return mockBulkUpdateUsers(userIds, patch);
}

export async function resendInviteModule1(
  userId: string,
): Promise<MockApiResponse<ResendInviteResponse>> {
  if (getApiBaseUrl()) {
    const token = (await getSupabaseAccessToken()) ?? "";
    const res = await resendAdminUserInvite(token, userId);
    return {
      ok: res.ok,
      status: res.status ?? (res.ok ? 200 : 400),
      data: res.data,
      error: res.error,
      errorCode: res.errorCode,
    };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockResendInvite(userId);
}

export async function listOwnershipItemsModule1() {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) {
    return unconfiguredResponse<{ items: OwnershipItemRecord[]; users: AdminUserRecord[] }>();
  }
  return mockListOwnershipItems();
}

export async function listRoleWorkspaceItemsModule1() {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<OwnershipItemRecord[]>();
  return mockListRoleWorkspaceItems();
}

export async function assignOwnershipModule1(input: {
  itemIds: string[];
  ownerId: string | null;
  deputyId: string | null;
  startDate: string;
  endDate: string;
}) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<{ updatedCount: number }>();
  return mockAssignOwnership(input);
}

export async function endOwnershipModule1(itemId: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<OwnershipItemRecord>();
  return mockEndOwnership(itemId);
}

export async function previewHandoverModule1(
  leavingUserId: string,
  successorUserId: string,
) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<HandoverPreviewResult>();
  return mockPreviewHandover(leavingUserId, successorUserId);
}

export async function executeHandoverModule1(input: {
  leavingUserId: string;
  successorUserId: string;
  simulateFailure?: boolean;
}) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<{ movedItems: number }>();
  return mockExecuteHandover(input);
}

export async function saveItemValueModule1(
  itemId: string,
  valueText: string,
  evidenceNote: string,
) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<OwnershipItemRecord>();
  return mockSaveItemValue(itemId, valueText, evidenceNote);
}

export async function verifyItemValueModule1(itemId: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<OwnershipItemRecord>();
  return mockVerifyItemValue(itemId);
}

export async function listPublishedYearsModule1() {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<string[]>();
  return mockListPublishedYears();
}

export async function listGuestsModule1() {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<GuestGrantRecord[]>();
  return mockListGuests();
}

export async function createGuestModule1(input: {
  full_name: string;
  email: string;
  published_year: string;
  expires_in_days: number;
}) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<GuestGrantRecord>();
  return mockCreateGuest(input);
}

export async function revokeGuestModule1(userId: string) {
  if (getApiBaseUrl() || !IS_MOCK_ENABLED) return unconfiguredResponse<void>();
  return mockRevokeGuest(userId);
}
