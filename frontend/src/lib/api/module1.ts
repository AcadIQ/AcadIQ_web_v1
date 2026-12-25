import {
  changePasswordWithApi,
  fetchAuthMe,
  forgotPasswordWithApi,
  loginWithApi,
  resetPasswordWithApi,
  type AuthMeResponse,
  type LoginInput,
  type LoginResponse,
} from "@/lib/api/auth";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  assignOwnership,
  bulkUpdateUsers,
  endOwnership,
  executeHandover,
  fetchMyProfile,
  fetchOwnership,
  fetchUserDetail,
  fetchWorkspaceItems,
  previewHandover,
  saveWorkspaceValue,
  verifyWorkspaceValue,
  type AssignOwnershipInput,
  type HandoverPreviewResult,
  type OwnershipItemRecord,
  type OwnershipMatrix,
  type OwnershipPerson,
  type SignInEventRecord,
  type UserDetail,
} from "@/lib/api/ownership";
import { sessionEndedResult, type ApiResult } from "@/lib/api/request";
import {
  createAdminUser,
  deleteAdminUser,
  listAdminUsers,
  resendAdminUserInvite,
  updateAdminUser,
  type AdminUserRecord,
  type CreateAdminUserInput,
  type CreateAdminUserResponse,
  type ListAdminUsersResponse,
  type ListUsersFilters,
  type ResendInviteResponse,
  type UpdateAdminUserInput,
} from "@/lib/api/users";
import {
  IS_MOCK_ENABLED,
  mockAssignOwnership,
  mockBulkUpdateUsers,
  mockDeleteUser,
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
  type MockApiResponse,
} from "@/lib/mock/module1MockServer";
import { getSupabaseAccessToken, signOutSupabaseSession } from "@/lib/supabase/client";

export type {
  GuestGrantRecord,
  HandoverPreviewResult,
  OwnershipItemRecord,
  OwnershipPerson,
  SignInEventRecord,
  UserDetail,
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

/** Gives the older API helpers a definite status. 0 means the server was not reached. */
function withStatus<T>(
  res: Omit<ApiResult<T>, "status"> & { status?: number },
): MockApiResponse<T> {
  return { ...res, status: res.status ?? 0 };
}

export async function signInModule1(
  input: LoginInput,
): Promise<MockApiResponse<LoginResponse>> {
  if (getApiBaseUrl()) return withStatus(await loginWithApi(input));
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

/** `devToken` exists only with the mock server, which cannot send email. */
export async function requestPasswordReset(
  email: string,
): Promise<MockApiResponse<{ devToken?: string }>> {
  if (getApiBaseUrl()) {
    const res = await forgotPasswordWithApi(email);
    return { ...res, data: undefined };
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockRequestPasswordReset(email);
}

export async function resetPasswordWithToken(
  token: string,
  newPassword: string,
): Promise<MockApiResponse<void>> {
  if (getApiBaseUrl()) return resetPasswordWithApi(token, newPassword);
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockResetPassword(token, newPassword);
}

export async function changePasswordModule1(
  accessToken: string,
  newPassword: string,
): Promise<MockApiResponse<void>> {
  if (getApiBaseUrl()) {
    return withStatus(await changePasswordWithApi(accessToken, newPassword));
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
    if (!token) return sessionEndedResult();
    return withStatus(await fetchAuthMe(token));
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockGetMe();
}

export async function getMyProfileModule1(): Promise<MockApiResponse<UserDetail>> {
  if (getApiBaseUrl()) return fetchMyProfile(await getSupabaseAccessToken());
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockGetProfile();
}

export async function listUsersModule1(
  limit?: number,
  cursor?: string,
  filters?: ListUsersFilters,
): Promise<MockApiResponse<ListAdminUsersResponse>> {
  if (getApiBaseUrl()) {
    const token = await getSupabaseAccessToken();
    if (!token) return sessionEndedResult();
    return withStatus(
      filters
        ? await listAdminUsers(token, limit, cursor, filters)
        : cursor
          ? await listAdminUsers(token, limit, cursor)
          : await listAdminUsers(token, limit),
    );
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockListUsers(filters, limit, cursor);
}

export async function getUserDetailModule1(
  userId: string,
): Promise<MockApiResponse<UserDetail>> {
  if (getApiBaseUrl()) {
    return fetchUserDetail(await getSupabaseAccessToken(), userId);
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockGetUserDetail(userId);
}

export async function createUserModule1(
  input: CreateAdminUserInput,
): Promise<MockApiResponse<CreateAdminUserResponse>> {
  if (getApiBaseUrl()) {
    const token = await getSupabaseAccessToken();
    if (!token) return sessionEndedResult();
    return withStatus(await createAdminUser(token, input));
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockCreateUser(input);
}

export async function updateUserModule1(
  userId: string,
  patch: UpdateAdminUserInput,
): Promise<MockApiResponse<AdminUserRecord>> {
  if (getApiBaseUrl()) {
    const token = await getSupabaseAccessToken();
    if (!token) return sessionEndedResult();
    return withStatus(await updateAdminUser(token, userId, patch));
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockUpdateUser(userId, patch);
}

export async function bulkUpdateUsersModule1(
  userIds: string[],
  patch: { role?: AdminUserRecord["role"]; active?: boolean },
): Promise<MockApiResponse<{ updatedCount: number }>> {
  if (getApiBaseUrl()) {
    return bulkUpdateUsers(await getSupabaseAccessToken(), userIds, patch);
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockBulkUpdateUsers(userIds, patch);
}

export async function deleteUserModule1(
  userId: string,
): Promise<MockApiResponse<undefined>> {
  if (getApiBaseUrl()) {
    const token = await getSupabaseAccessToken();
    if (!token) return sessionEndedResult();
    return withStatus(await deleteAdminUser(token, userId));
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockDeleteUser(userId);
}

export async function resendInviteModule1(
  userId: string,
): Promise<MockApiResponse<ResendInviteResponse>> {
  if (getApiBaseUrl()) {
    const token = await getSupabaseAccessToken();
    if (!token) return sessionEndedResult();
    return withStatus(await resendAdminUserInvite(token, userId));
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockResendInvite(userId);
}

export async function listOwnershipItemsModule1(
  options: { unownedOnly?: boolean } = {},
): Promise<MockApiResponse<OwnershipMatrix>> {
  if (getApiBaseUrl()) {
    return fetchOwnership(await getSupabaseAccessToken(), options);
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockListOwnershipItems(options);
}

export async function listRoleWorkspaceItemsModule1(): Promise<
  MockApiResponse<OwnershipItemRecord[]>
> {
  if (getApiBaseUrl()) return fetchWorkspaceItems(await getSupabaseAccessToken());
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockListRoleWorkspaceItems();
}

export async function assignOwnershipModule1(
  input: AssignOwnershipInput,
): Promise<MockApiResponse<{ updatedCount: number }>> {
  if (getApiBaseUrl()) return assignOwnership(await getSupabaseAccessToken(), input);
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockAssignOwnership(input);
}

export async function endOwnershipModule1(
  itemId: string,
): Promise<MockApiResponse<OwnershipItemRecord>> {
  if (getApiBaseUrl()) return endOwnership(await getSupabaseAccessToken(), itemId);
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockEndOwnership(itemId);
}

export async function previewHandoverModule1(
  leavingUserId: string,
  successorUserId: string,
): Promise<MockApiResponse<HandoverPreviewResult>> {
  if (getApiBaseUrl()) {
    return previewHandover(
      await getSupabaseAccessToken(),
      leavingUserId,
      successorUserId,
    );
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockPreviewHandover(leavingUserId, successorUserId);
}

export async function executeHandoverModule1(input: {
  leavingUserId: string;
  successorUserId: string;
}): Promise<MockApiResponse<{ movedItems: number }>> {
  if (getApiBaseUrl()) {
    return executeHandover(
      await getSupabaseAccessToken(),
      input.leavingUserId,
      input.successorUserId,
    );
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockExecuteHandover(input);
}

export async function saveItemValueModule1(
  itemId: string,
  valueText: string,
  evidenceNote: string,
): Promise<MockApiResponse<OwnershipItemRecord>> {
  if (getApiBaseUrl()) {
    return saveWorkspaceValue(
      await getSupabaseAccessToken(),
      itemId,
      valueText,
      evidenceNote,
    );
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockSaveItemValue(itemId, valueText, evidenceNote);
}

/** `seenAt` is the `last_edited_at` of the version on screen, unchanged. */
export async function verifyItemValueModule1(
  itemId: string,
  seenAt: string | null,
): Promise<MockApiResponse<OwnershipItemRecord>> {
  if (getApiBaseUrl()) {
    return verifyWorkspaceValue(
      await getSupabaseAccessToken(),
      itemId,
      seenAt,
    );
  }
  if (!IS_MOCK_ENABLED) return unconfiguredResponse();
  return mockVerifyItemValue(itemId, seenAt);
}

// Guest access is a development preview. No menu links to it and it has no API.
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
