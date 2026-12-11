"use client";

import { memo, useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  createAdminUser,
  listAdminUsers,
  resendAdminUserInvite,
  updateAdminUser,
  type AdminUserRecord,
  type AppRole,
  type InviteStatus,
} from "@/lib/api/users";
import { getSupabaseAccessToken } from "@/lib/supabase/client";

export interface UsersTabProps {
  currentUserId?: string;
}

const ROLE_OPTIONS: { value: AppRole; label: string }[] = [
  { value: "admin", label: "Admin" },
  { value: "owner", label: "Owner" },
  { value: "reviewer", label: "Reviewer" },
  { value: "viewer", label: "Viewer" },
  { value: "guest", label: "Guest" },
];

const INVITE_STATUS_STYLE: Record<
  InviteStatus,
  { label: string; classes: string; dotClass: string }
> = {
  pending: {
    label: "Pending",
    classes: "border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A]",
    dotClass: "bg-[#64748B]",
  },
  sent: {
    label: "Sent",
    classes: "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]",
    dotClass: "bg-[#154CB3]",
  },
  failed: {
    label: "Failed",
    classes: "border-red-200 bg-red-50 text-red-700",
    dotClass: "bg-red-600",
  },
  accepted: {
    label: "Accepted",
    classes: "border-emerald-200 bg-emerald-50 text-emerald-800",
    dotClass: "bg-emerald-600",
  },
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-z0-9_.-]{3,32}$/;
const DEFAULT_PAGE_LIMIT = 50;

interface InviteFormErrors {
  fullName?: string;
  email?: string;
  username?: string;
  form?: string;
}

interface DeliveryWarningState {
  user: AdminUserRecord;
  message: string;
}

function formatDateLabel(value: string | null, emptyLabel: string): string {
  if (!value) {
    return emptyLabel;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatUsersApiError(
  result: { status?: number; errorCode?: string; error?: string },
  fallback: string,
): string {
  if (result.status === 409 || result.errorCode === "conflict") {
    if (result.error && result.error !== "conflict") {
      return result.error;
    }
    return "Cannot complete change: at least one active admin must remain in the tenant.";
  }
  return result.error || fallback;
}

function mergeUniqueUsers(
  existing: AdminUserRecord[],
  incoming: AdminUserRecord[],
): AdminUserRecord[] {
  const seen = new Set(existing.map((user) => user.id));
  const next = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      next.push(item);
    }
  }
  return next;
}

/**
 * Apex Admin directory and onboarding workspace for inviting tenant users,
 * managing roles and active status, and retrying failed invitation emails.
 */
export const UsersTab = memo(function UsersTab({ currentUserId }: UsersTabProps) {
  const apiBaseUrl = getApiBaseUrl();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(apiBaseUrl));
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [deliveryWarning, setDeliveryWarning] =
    useState<DeliveryWarningState | null>(null);

  const [busyUserIds, setBusyUserIds] = useState<Record<string, boolean>>({});

  // Invite dialog state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<AppRole>("viewer");
  const [previousNonAdminRole, setPreviousNonAdminRole] =
    useState<AppRole>("viewer");
  const [makeAdmin, setMakeAdmin] = useState(false);
  const [inviteErrors, setInviteErrors] = useState<InviteFormErrors>({});
  const [isInviting, setIsInviting] = useState(false);

  // Activate/Deactivate confirmation dialog state
  const [confirmTarget, setConfirmTarget] = useState<AdminUserRecord | null>(
    null,
  );
  const [isConfirmingToggle, setIsConfirmingToggle] = useState(false);

  const setUserBusy = useCallback((userId: string, busy: boolean) => {
    setBusyUserIds((prev) => {
      if (busy) {
        return { ...prev, [userId]: true };
      }
      const next = { ...prev };
      delete next[userId];
      return next;
    });
  }, []);

  useEffect(() => {
    if (!apiBaseUrl) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      if (cancelled) {
        return;
      }
      if (!token) {
        setLoadError(
          "Sign in with an active Apex Admin session to manage tenant users.",
        );
        setIsLoading(false);
        return;
      }

      const result = await listAdminUsers(token, DEFAULT_PAGE_LIMIT);
      if (cancelled) {
        return;
      }

      if (!result.ok || !result.data) {
        setLoadError(
          formatUsersApiError(result, "Unable to load tenant user directory."),
        );
        setIsLoading(false);
        return;
      }

      setUsers(result.data.items);
      setNextCursor(result.data.next_cursor);
      setLoadError(null);
      setIsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl]);

  const handleRefresh = useCallback(async () => {
    if (!apiBaseUrl) {
      return;
    }
    setIsLoading(true);
    setLoadError(null);

    const token = await getSupabaseAccessToken();
    if (!token) {
      setLoadError(
        "Sign in with an active Apex Admin session to manage tenant users.",
      );
      setIsLoading(false);
      return;
    }

    const result = await listAdminUsers(token, DEFAULT_PAGE_LIMIT);
    if (!result.ok || !result.data) {
      setLoadError(
        formatUsersApiError(result, "Unable to load tenant user directory."),
      );
      setIsLoading(false);
      return;
    }

    setUsers(result.data.items);
    setNextCursor(result.data.next_cursor);
    setIsLoading(false);
  }, [apiBaseUrl]);

  const handleLoadMore = useCallback(async () => {
    if (!nextCursor || isLoadingMore) {
      return;
    }
    setIsLoadingMore(true);
    setActionError(null);

    const token = await getSupabaseAccessToken();
    if (!token) {
      setActionError("Missing session token. Please sign in again.");
      setIsLoadingMore(false);
      return;
    }

    const result = await listAdminUsers(token, DEFAULT_PAGE_LIMIT, nextCursor);
    if (!result.ok || !result.data) {
      setActionError(
        formatUsersApiError(result, "Failed to load additional users."),
      );
      setIsLoadingMore(false);
      return;
    }

    setUsers((prev) => mergeUniqueUsers(prev, result.data?.items ?? []));
    setNextCursor(result.data.next_cursor);
    setIsLoadingMore(false);
  }, [nextCursor, isLoadingMore]);

  const resetInviteForm = useCallback(() => {
    setFullName("");
    setEmail("");
    setUsername("");
    setRole("viewer");
    setPreviousNonAdminRole("viewer");
    setMakeAdmin(false);
    setInviteErrors({});
  }, []);

  const closeInviteDialog = useCallback(() => {
    if (isInviting) {
      return;
    }
    setInviteOpen(false);
    resetInviteForm();
  }, [isInviting, resetInviteForm]);

  const closeConfirmDialog = useCallback(() => {
    if (isConfirmingToggle) {
      return;
    }
    setConfirmTarget(null);
  }, [isConfirmingToggle]);

  useEffect(() => {
    if (!inviteOpen && !confirmTarget) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (confirmTarget && !isConfirmingToggle) {
        event.preventDefault();
        setConfirmTarget(null);
        return;
      }
      if (inviteOpen && !isInviting) {
        event.preventDefault();
        closeInviteDialog();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [
    inviteOpen,
    confirmTarget,
    isInviting,
    isConfirmingToggle,
    closeInviteDialog,
  ]);

  const handleRoleSelectInModal = (nextRole: AppRole) => {
    setRole(nextRole);
    if (nextRole === "admin") {
      setMakeAdmin(true);
    } else {
      setPreviousNonAdminRole(nextRole);
      setMakeAdmin(false);
    }
  };

  const handleMakeAdminToggle = (checked: boolean) => {
    setMakeAdmin(checked);
    if (checked) {
      if (role !== "admin") {
        setPreviousNonAdminRole(role);
      }
      setRole("admin");
    } else {
      setRole(
        previousNonAdminRole === "admin" ? "viewer" : previousNonAdminRole,
      );
    }
  };

  const validateInviteForm = (): InviteFormErrors => {
    const errors: InviteFormErrors = {};
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    const trimmedUsername = username.trim();

    if (trimmedName.length < 2 || trimmedName.length > 120) {
      errors.fullName = "Full name must be between 2 and 120 characters.";
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      errors.email = "Enter a valid email address.";
    }
    if (trimmedUsername.length > 0 && !USERNAME_PATTERN.test(trimmedUsername)) {
      errors.username =
        "Username must be 3–32 characters using lowercase letters, numbers, '.', '_' or '-'.";
    }
    return errors;
  };

  const handleInviteSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const errors = validateInviteForm();
    if (Object.keys(errors).length > 0) {
      setInviteErrors(errors);
      return;
    }

    setIsInviting(true);
    setInviteErrors({});
    setActionError(null);

    const token = await getSupabaseAccessToken();
    if (!token) {
      setInviteErrors({
        form: "Missing session token. Please sign in again.",
      });
      setIsInviting(false);
      return;
    }

    const effectiveRole: AppRole = makeAdmin ? "admin" : role;
    const result = await createAdminUser(token, {
      full_name: fullName.trim(),
      email: email.trim(),
      ...(username.trim() ? { username: username.trim() } : {}),
      role: effectiveRole,
      is_admin: effectiveRole === "admin",
    });

    if (!result.ok || !result.data) {
      setInviteErrors({
        form: formatUsersApiError(result, "Unable to invite user."),
      });
      setIsInviting(false);
      return;
    }

    const created = result.data;
    setUsers((prev) => [
      created.user,
      ...prev.filter((existing) => existing.id !== created.user.id),
    ]);

    const emailFailed =
      created.warnings?.includes("email_delivery_failed") ||
      created.invite.status === "failed" ||
      created.user.invite_status === "failed";

    setStatusMessage(`Invitation sent to ${created.user.email}`);
    if (emailFailed) {
      setDeliveryWarning({
        user: created.user,
        message: `Email delivery failed for ${created.user.email} (email_delivery_failed). Retry sending their invitation.`,
      });
    } else {
      setDeliveryWarning(null);
    }

    setIsInviting(false);
    setInviteOpen(false);
    resetInviteForm();
  };

  const handleResendInvite = useCallback(
    async (targetUser: AdminUserRecord) => {
      setActionError(null);
      setUserBusy(targetUser.id, true);

      const token = await getSupabaseAccessToken();
      if (!token) {
        setActionError("Missing session token. Please sign in again.");
        setUserBusy(targetUser.id, false);
        return;
      }

      const result = await resendAdminUserInvite(token, targetUser.id);
      if (!result.ok || !result.data) {
        setActionError(
          formatUsersApiError(result, "Unable to resend user invitation."),
        );
        setUserBusy(targetUser.id, false);
        return;
      }

      const nextStatus = result.data.invite.status;
      const updatedUser: AdminUserRecord = {
        ...targetUser,
        invite_status: nextStatus,
        temp_password_expires_at: result.data.invite.expires_at,
        invite_seq: targetUser.invite_seq + 1,
      };

      setUsers((prev) =>
        prev.map((row) => (row.id === targetUser.id ? updatedUser : row)),
      );

      const emailFailed =
        result.data.warnings?.includes("email_delivery_failed") ||
        nextStatus === "failed";

      if (emailFailed) {
        setDeliveryWarning({
          user: updatedUser,
          message: `Email delivery failed for ${updatedUser.email} (email_delivery_failed). Retry sending their invitation.`,
        });
      } else {
        setDeliveryWarning((prev) =>
          prev?.user.id === targetUser.id ? null : prev,
        );
        setStatusMessage(`Invitation sent to ${updatedUser.email}`);
      }

      setUserBusy(targetUser.id, false);
    },
    [setUserBusy],
  );

  const handleRoleChange = useCallback(
    async (targetUser: AdminUserRecord, nextRole: AppRole) => {
      if (nextRole === targetUser.role) {
        return;
      }
      setActionError(null);
      setStatusMessage(null);
      setUserBusy(targetUser.id, true);

      const token = await getSupabaseAccessToken();
      if (!token) {
        setActionError("Missing session token. Please sign in again.");
        setUserBusy(targetUser.id, false);
        return;
      }

      const result = await updateAdminUser(token, targetUser.id, {
        role: nextRole,
      });
      if (!result.ok || !result.data) {
        setActionError(
          formatUsersApiError(result, "Unable to update user role."),
        );
        setUserBusy(targetUser.id, false);
        return;
      }

      const updatedUser = result.data;
      setUsers((prev) =>
        prev.map((row) => (row.id === targetUser.id ? updatedUser : row)),
      );
      setStatusMessage(
        `Updated role for ${updatedUser.full_name} to ${updatedUser.role}.`,
      );
      setUserBusy(targetUser.id, false);
    },
    [setUserBusy],
  );

  const handleConfirmToggleActive = async () => {
    if (!confirmTarget) {
      return;
    }
    const targetUser = confirmTarget;
    const nextActive = !targetUser.active;

    setIsConfirmingToggle(true);
    setActionError(null);
    setStatusMessage(null);
    setUserBusy(targetUser.id, true);

    const token = await getSupabaseAccessToken();
    if (!token) {
      setActionError("Missing session token. Please sign in again.");
      setIsConfirmingToggle(false);
      setUserBusy(targetUser.id, false);
      setConfirmTarget(null);
      return;
    }

    const result = await updateAdminUser(token, targetUser.id, {
      active: nextActive,
    });

    if (!result.ok || !result.data) {
      setActionError(
        formatUsersApiError(
          result,
          `Unable to ${nextActive ? "activate" : "deactivate"} ${targetUser.full_name}.`,
        ),
      );
      setIsConfirmingToggle(false);
      setUserBusy(targetUser.id, false);
      setConfirmTarget(null);
      return;
    }

    const updatedUser = result.data;
    setUsers((prev) =>
      prev.map((row) => (row.id === targetUser.id ? updatedUser : row)),
    );
    setStatusMessage(
      `${updatedUser.full_name} is now ${updatedUser.active ? "active" : "inactive"}.`,
    );
    setIsConfirmingToggle(false);
    setUserBusy(targetUser.id, false);
    setConfirmTarget(null);
  };

  if (!apiBaseUrl) {
    return (
      <Card accentColor="primary" className="p-6">
        <div className="flex items-start gap-3">
          <span
            aria-hidden="true"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
          >
            <Users className="h-4 w-4" />
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#0F172A]">
              Tenant User Provisioning Unavailable in Local Preview
            </h2>
            <p className="text-sm text-[#64748B]">
              Configure <code className="font-mono text-xs">NEXT_PUBLIC_API_BASE_URL</code> and sign in
              as an Apex Admin to invite users, manage roles, and track onboarding invitations.
            </p>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {statusMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-[#154CB3]/25 bg-[#154CB3]/8 px-4 py-2.5 text-xs font-medium text-[#011F7B]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#154CB3]" aria-hidden="true" />
            {statusMessage}
          </span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
          >
            Dismiss
          </button>
        </div>
      )}

      {deliveryWarning && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#FFBA09]/80 bg-[#FFBA09]/18 px-4 py-3 text-xs font-medium text-[#0F172A]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle
              className="h-4 w-4 shrink-0 text-[#011F7B]"
              aria-hidden="true"
            />
            {deliveryWarning.message}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={Boolean(busyUserIds[deliveryWarning.user.id])}
              onClick={() => void handleResendInvite(deliveryWarning.user)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
            >
              <Mail className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
              Resend invite
            </button>
            <button
              type="button"
              onClick={() => setDeliveryWarning(null)}
              className="text-xs font-semibold text-[#0F172A] underline underline-offset-2 hover:text-[#011F7B]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {actionError}
          </span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-semibold text-red-700 hover:text-red-900"
          >
            Dismiss
          </button>
        </div>
      )}

      <Card accentColor="primary">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
              aria-hidden="true"
            >
              <Users className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Tenant Users &amp; Invitations
              </h2>
              <p className="text-xs text-[#64748B]">
                Provision institutional accounts, assign roles, and monitor invitation onboarding
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefresh()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#154CB3]/40 hover:text-[#011F7B] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => {
                resetInviteForm();
                setInviteOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
            >
              <UserPlus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
              Invite user
            </button>
          </div>
        </div>

        {isLoading ? (
          <div className="px-5 py-10 flex items-center justify-center gap-2.5 text-sm text-[#64748B]">
            <Loader2 className="h-4 w-4 animate-spin text-[#154CB3]" aria-hidden="true" />
            <span>Loading tenant users...</span>
          </div>
        ) : loadError ? (
          <div className="px-5 py-8 text-center space-y-3">
            <p role="alert" className="text-sm font-medium text-red-700">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#011F7B] hover:border-[#154CB3]"
            >
              Retry
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#0F172A]">
              No users provisioned yet.
            </p>
            <p className="text-xs text-[#64748B]">
              Use Invite user to onboard institutional faculty, reviewers, or administrators.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E2E8F0] text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Name
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Email
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Username
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Role
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Admin
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Active
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Invite Status
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Last Login
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Created
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] bg-[#FFFFFF]">
                  {users.map((user) => {
                    const isSelf = Boolean(currentUserId && user.id === currentUserId);
                    const isRowBusy = Boolean(busyUserIds[user.id]);
                    const inviteBadge = INVITE_STATUS_STYLE[user.invite_status];
                    const canResend =
                      user.active &&
                      user.invite_status !== "accepted" &&
                      user.must_change_password;

                    return (
                      <tr key={user.id} className="hover:bg-[#F8FAFC]/70">
                        <td className="px-4 py-3 font-semibold text-[#0F172A] whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <span>{user.full_name}</span>
                            {isSelf && (
                              <span className="inline-flex items-center rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#011F7B]">
                                You
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[#0F172A] whitespace-nowrap">
                          {user.email}
                        </td>
                        <td className="px-4 py-3 font-mono text-[#64748B] whitespace-nowrap">
                          {user.username || "—"}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <select
                            aria-label={`Role for ${user.full_name}`}
                            value={user.role}
                            disabled={isSelf || isRowBusy}
                            title={
                              isSelf
                                ? "You cannot modify your own role"
                                : undefined
                            }
                            onChange={(event) =>
                              void handleRoleChange(
                                user,
                                event.target.value as AppRole,
                              )
                            }
                            className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                          >
                            {ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {user.is_apex_admin ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#FFBA09]/70 bg-[#FFBA09]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F172A]">
                              <ShieldCheck className="h-3 w-3 text-[#011F7B]" aria-hidden="true" />
                              Apex Admin
                            </span>
                          ) : user.is_admin ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B]">
                              Admin
                            </span>
                          ) : (
                            <span className="text-[#64748B]">Standard</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                              user.active
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                user.active ? "bg-emerald-600" : "bg-[#64748B]"
                              }`}
                              aria-hidden="true"
                            />
                            {user.active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${inviteBadge.classes}`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${inviteBadge.dotClass}`}
                              aria-hidden="true"
                            />
                            {inviteBadge.label}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                          {formatDateLabel(user.last_login_at, "Never")}
                        </td>
                        <td className="px-4 py-3 text-[#64748B] whitespace-nowrap">
                          {formatDateLabel(user.created_at, "—")}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            {canResend && (
                              <button
                                type="button"
                                disabled={isRowBusy}
                                onClick={() => void handleResendInvite(user)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#154CB3]/30 bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                              >
                                <Mail className="h-3 w-3" aria-hidden="true" />
                                Resend invite
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={isSelf || isRowBusy}
                              title={
                                isSelf
                                  ? "You cannot change your own active status"
                                  : undefined
                              }
                              onClick={() => setConfirmTarget(user)}
                              className={`inline-flex items-center rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                                user.active
                                  ? "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                                  : "border-[#154CB3]/30 bg-[#154CB3]/10 text-[#011F7B] hover:bg-[#154CB3]/18"
                              }`}
                            >
                              {user.active ? "Deactivate" : "Activate"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {nextCursor && (
              <div className="px-5 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-center">
                <button
                  type="button"
                  disabled={isLoadingMore}
                  onClick={() => void handleLoadMore()}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                >
                  {isLoadingMore ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Loading more...
                    </>
                  ) : (
                    "Load more"
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </Card>

      {/* Invite User Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="invite-user-dialog-title"
            className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-xl overflow-hidden"
          >
            <div className="h-[3px] w-full bg-[#011F7B]" aria-hidden="true" />
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#FFBA09]/60 bg-[#FFBA09]/20 text-[#011F7B]"
                >
                  <Plus className="h-4 w-4" />
                </span>
                <div>
                  <h3
                    id="invite-user-dialog-title"
                    className="text-base font-semibold text-[#0F172A]"
                  >
                    Invite User
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    An onboarding invitation email will be dispatched automatically.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeInviteDialog}
                aria-label="Close invite dialog"
                className="rounded-md p-1 text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={(event) => void handleInviteSubmit(event)}
              className="p-5 space-y-4"
            >
              {inviteErrors.form && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                >
                  {inviteErrors.form}
                </div>
              )}

              <div>
                <label
                  htmlFor="invite-full-name"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Full Name
                </label>
                <input
                  id="invite-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  aria-invalid={Boolean(inviteErrors.fullName)}
                  aria-describedby={
                    inviteErrors.fullName ? "invite-full-name-error" : undefined
                  }
                  placeholder="Alice Doe"
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                />
                {inviteErrors.fullName && (
                  <p
                    id="invite-full-name-error"
                    role="alert"
                    className="mt-1 text-xs font-medium text-red-700"
                  >
                    {inviteErrors.fullName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="invite-email"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Email
                </label>
                <input
                  id="invite-email"
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  aria-invalid={Boolean(inviteErrors.email)}
                  aria-describedby={
                    inviteErrors.email ? "invite-email-error" : undefined
                  }
                  placeholder="alice@example.edu"
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                />
                {inviteErrors.email && (
                  <p
                    id="invite-email-error"
                    role="alert"
                    className="mt-1 text-xs font-medium text-red-700"
                  >
                    {inviteErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="invite-username"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Username (optional)
                </label>
                <input
                  id="invite-username"
                  type="text"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  aria-invalid={Boolean(inviteErrors.username)}
                  aria-describedby={
                    inviteErrors.username ? "invite-username-error" : undefined
                  }
                  placeholder="alice.doe"
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                />
                {inviteErrors.username && (
                  <p
                    id="invite-username-error"
                    role="alert"
                    className="mt-1 text-xs font-medium text-red-700"
                  >
                    {inviteErrors.username}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="invite-role"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Role
                </label>
                <select
                  id="invite-role"
                  value={role}
                  disabled={makeAdmin}
                  onChange={(event) =>
                    handleRoleSelectInModal(event.target.value as AppRole)
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                >
                  {ROLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <label
                htmlFor="invite-make-admin"
                className="flex items-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 cursor-pointer"
              >
                <input
                  id="invite-make-admin"
                  type="checkbox"
                  checked={makeAdmin}
                  onChange={(event) =>
                    handleMakeAdminToggle(event.target.checked)
                  }
                  className="h-4 w-4 rounded border-[#E2E8F0] text-[#011F7B] focus:ring-[#154CB3]"
                />
                <span className="text-xs font-semibold text-[#0F172A]">
                  Make admin
                </span>
              </label>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isInviting}
                  onClick={closeInviteDialog}
                  className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2 text-xs font-semibold text-[#64748B] hover:text-[#0F172A] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isInviting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                >
                  {isInviting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      Sending...
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                      Send invitation
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Activate / Deactivate Confirmation Dialog */}
      {confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-active-dialog-title"
            className="w-full max-w-sm rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-xl overflow-hidden"
          >
            <div
              className={`h-[3px] w-full ${
                confirmTarget.active ? "bg-red-600" : "bg-[#154CB3]"
              }`}
              aria-hidden="true"
            />
            <div className="p-5 space-y-4">
              <div className="space-y-1.5">
                <h3
                  id="confirm-active-dialog-title"
                  className="text-base font-semibold text-[#0F172A]"
                >
                  {confirmTarget.active ? "Deactivate" : "Activate"}{" "}
                  {confirmTarget.full_name}?
                </h3>
                <p className="text-xs text-[#64748B] leading-relaxed">
                  {confirmTarget.active
                    ? `This will immediately block sign-in access for ${confirmTarget.email}.`
                    : `This will restore sign-in access for ${confirmTarget.email}.`}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isConfirmingToggle}
                  onClick={closeConfirmDialog}
                  className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2 text-xs font-semibold text-[#64748B] hover:text-[#0F172A] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isConfirmingToggle}
                  onClick={() => void handleConfirmToggleActive()}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] ${
                    confirmTarget.active
                      ? "bg-red-700 hover:bg-red-800"
                      : "bg-[#011F7B] hover:bg-[#154CB3]"
                  }`}
                >
                  {isConfirmingToggle
                    ? "Updating..."
                    : confirmTarget.active
                      ? "Confirm Deactivate"
                      : "Confirm Activate"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
