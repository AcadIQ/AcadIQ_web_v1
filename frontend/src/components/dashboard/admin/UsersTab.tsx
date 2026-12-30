"use client";

import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from "lucide-react";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";
import {
  useAcadIQControlState,
  type ManagedUserRecord,
  type ManagedUserRole,
  type ManagedUserStatus,
} from "@/lib/admin/controlStore";
import {
  bulkUpdateUsersModule1,
  createUserModule1,
  deleteUserModule1,
  isUsingMockBackend,
  listUsersModule1,
  resendInviteModule1,
  updateUserModule1,
} from "@/lib/api/module1";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  type AdminUserRecord,
  type AppRole,
  type InviteStatus,
  type ListUsersFilters,
  type UserStatusFilter,
} from "@/lib/api/users";
import { getDisplayReference } from "@/lib/api/request";
import {
  ALL_ROLE_OPTIONS,
  ASSIGNABLE_ROLE_OPTIONS,
  DEFAULT_ASSIGNABLE_ROLE,
  getRoleLabel,
  isAssignableRole,
} from "@/lib/roles";
import { DashboardSessionContext } from "@/lib/session/sessionContext";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";

export interface UsersTabProps {
  currentUserId?: string;
}

/** Admin and Owner on real backend; all 5 roles in local mock mode. */
function RoleSelectOptions({ current }: { current?: AppRole }) {
  const mockMode = isUsingMockBackend();
  const options = mockMode ? ALL_ROLE_OPTIONS : ASSIGNABLE_ROLE_OPTIONS;
  return (
    <>
      {!mockMode && current && !isAssignableRole(current) && (
        <option value={current} disabled>
          {getRoleLabel(current)}
        </option>
      )}
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </>
  );
}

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
const PAGE_SIZE_OPTIONS = [10, 25, 50];
const DEFAULT_PAGE_SIZE = PAGE_SIZE_OPTIONS[0];
const FILTER_DELAY_MS = 300;
const MAX_BULK_USERS = 100;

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

function emailFailureMessage(email: string, warnings?: string[]): string {
  const reason =
    warnings?.find((warning) => warning !== "email_delivery_failed") ??
    "email_delivery_failed";
  return `Email delivery failed for ${email} (${reason}). Retry sending their invitation.`;
}

function formatUsersApiError(
  result: {
    status?: number;
    errorCode?: string;
    error?: string;
    referenceCode?: string;
  },
  fallback: string,
): string {
  const isBareConflict = result.status === 409 && result.error === "conflict";
  const message = isBareConflict
    ? "Cannot complete change: at least one active admin must remain in the tenant."
    : result.error || fallback;
  const reference = getDisplayReference(result);
  return reference ? `${message} Reference: ${reference}` : message;
}

/**
 * Apex Admin directory and onboarding workspace for inviting tenant users,
 * managing roles and active status, and retrying failed invitation emails.
 */
export const UsersTab = memo(function UsersTab({ currentUserId }: UsersTabProps) {
  const apiBaseUrl = getApiBaseUrl();
  const hasDirectoryBackend = Boolean(apiBaseUrl) || isUsingMockBackend();
  const session = useContext(DashboardSessionContext);
  const selfId = currentUserId ?? session?.me?.user_id;
  const handleAuthError = useAuthErrorHandler();

  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [isLoading, setIsLoading] = useState<boolean>(() => hasDirectoryBackend);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  // The cursor that opened each page up to the current one; the first page has none.
  const [pageCursors, setPageCursors] = useState<(string | undefined)[]>([
    undefined,
  ]);
  const pageNumber = pageCursors.length;
  const pageCursor = pageCursors[pageNumber - 1];
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [deliveryWarning, setDeliveryWarning] =
    useState<DeliveryWarningState | null>(null);

  const [busyUserIds, setBusyUserIds] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<AppRole | "all">("all");
  const [statusFilter, setStatusFilter] = useState<
    UserStatusFilter | "all"
  >("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkRole, setBulkRole] = useState<AppRole>(DEFAULT_ASSIGNABLE_ROLE);
  const [pendingBulk, setPendingBulk] = useState<{
    patch: { active?: boolean; role?: AppRole };
    question: string;
  } | null>(null);
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  const [pendingRoleChange, setPendingRoleChange] = useState<{
    user: AdminUserRecord;
    nextRole: AppRole;
  } | null>(null);

  // Invite dialog state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<AppRole>(DEFAULT_ASSIGNABLE_ROLE);
  const makeAdmin = role === "admin";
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

  const [deleteTarget, setDeleteTarget] = useState<AdminUserRecord | null>(
    null,
  );
  const [isDeleting, setIsDeleting] = useState(false);

  const showFirstPage = useCallback(() => {
    setPageCursors([undefined]);
    setSelectedIds([]);
  }, []);

  const trimmedQuery = searchQuery.trim();
  const filters = useMemo<ListUsersFilters | undefined>(() => {
    const next: ListUsersFilters = {
      ...(trimmedQuery ? { query: trimmedQuery } : {}),
      ...(roleFilter !== "all" ? { role: roleFilter } : {}),
      ...(statusFilter !== "all" ? { status: statusFilter } : {}),
    };
    return Object.keys(next).length > 0 ? next : undefined;
  }, [trimmedQuery, roleFilter, statusFilter]);

  /** Goes up with every new list request, so replies to older ones are ignored. */
  const listRunRef = useRef(0);
  const hasRequestedRef = useRef(false);

  const loadUsers = useCallback(async () => {
    const run = ++listRunRef.current;
    setIsLoading(true);
    setLoadError(null);

    const result = await listUsersModule1(pageSize, pageCursor, filters);
    if (run !== listRunRef.current || handleAuthError(result)) {
      return;
    }
    setIsLoading(false);
    if (!result.ok || !result.data) {
      setLoadError(
        formatUsersApiError(result, "Unable to load tenant user directory."),
      );
      return;
    }
    // The last row of this page is gone, so show the page before it.
    if (result.data.items.length === 0 && pageNumber > 1) {
      setPageCursors((prev) => prev.slice(0, -1));
      return;
    }
    setUsers(result.data.items);
    setNextCursor(result.data.next_cursor);
  }, [filters, pageSize, pageCursor, pageNumber, handleAuthError]);

  useEffect(() => {
    if (!hasDirectoryBackend) {
      return;
    }
    // Load at once when the page opens, then wait for typing to pause.
    const timer = window.setTimeout(
      () => {
        hasRequestedRef.current = true;
        void loadUsers();
      },
      hasRequestedRef.current ? FILTER_DELAY_MS : 0,
    );
    return () => {
      window.clearTimeout(timer);
      listRunRef.current += 1;
    };
  }, [hasDirectoryBackend, loadUsers]);

  const showNextPage = () => {
    if (!nextCursor || isLoading) {
      return;
    }
    setPageCursors((prev) => [...prev, nextCursor]);
    setSelectedIds([]);
  };

  const showPreviousPage = () => {
    setPageCursors((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
    setSelectedIds([]);
  };

  const resetInviteForm = useCallback(() => {
    setFullName("");
    setEmail("");
    setUsername("");
    setRole(DEFAULT_ASSIGNABLE_ROLE);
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


    const result = await createUserModule1({
      full_name: fullName.trim(),
      email: email.trim(),
      ...(username.trim() ? { username: username.trim() } : {}),
      role,
      is_admin: makeAdmin,
    });
    if (handleAuthError(result)) return;

    if (!result.ok || !result.data) {
      setInviteErrors({
        form: formatUsersApiError(result, "Unable to invite user."),
      });
      setIsInviting(false);
      return;
    }

    const created = result.data;
    if (pageNumber === 1) {
      setUsers((prev) => [
        created.user,
        ...prev.filter((existing) => existing.id !== created.user.id),
      ]);
    } else {
      showFirstPage();
    }

    const emailFailed =
      created.warnings?.includes("email_delivery_failed") ||
      created.invite.status === "failed" ||
      created.user.invite_status === "failed";

    setStatusMessage(
      emailFailed
        ? `Account created for ${created.user.email}`
        : `Invitation sent to ${created.user.email}`,
    );
    if (emailFailed) {
      setDeliveryWarning({
        user: created.user,
        message: emailFailureMessage(created.user.email, created.warnings),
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


      const result = await resendInviteModule1(targetUser.id);
      if (handleAuthError(result)) return;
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
          message: emailFailureMessage(updatedUser.email, result.data.warnings),
        });
      } else {
        setDeliveryWarning((prev) =>
          prev?.user.id === targetUser.id ? null : prev,
        );
        setStatusMessage(`Invitation sent to ${updatedUser.email}`);
      }

      setUserBusy(targetUser.id, false);
    },
    [setUserBusy, handleAuthError],
  );

  const executeRoleChange = useCallback(
    async (targetUser: AdminUserRecord, nextRole: AppRole) => {
      if (nextRole === targetUser.role) {
        return;
      }
      setActionError(null);
      setStatusMessage(null);
      setUserBusy(targetUser.id, true);


      const result = await updateUserModule1(targetUser.id, {
        role: nextRole,
      });
      if (handleAuthError(result)) return;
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
        `Updated role for ${updatedUser.full_name} to ${getRoleLabel(updatedUser.role)}.`,
      );
      setUserBusy(targetUser.id, false);
    },
    [setUserBusy, handleAuthError],
  );

  const handleRoleChange = useCallback(
    (targetUser: AdminUserRecord, nextRole: AppRole) => {
      if (nextRole === targetUser.role) return;
      setPendingRoleChange({ user: targetUser, nextRole });
    },
    [],
  );

  const selectableUsers = users
    .filter((u) => u.id !== selfId)
    .slice(0, MAX_BULK_USERS);
  const isSelectionTooBig = selectedIds.length > MAX_BULK_USERS;

  const handleConfirmBulk = async () => {
    if (!pendingBulk) return;
    setActionError(null);
    setStatusMessage(null);
    setIsBulkSaving(true);
    const res = await bulkUpdateUsersModule1(selectedIds, pendingBulk.patch);
    if (handleAuthError(res)) return;
    setIsBulkSaving(false);
    setPendingBulk(null);
    if (!res.ok || !res.data) {
      setActionError(formatUsersApiError(res, "Bulk user update failed."));
      return;
    }
    setSelectedIds([]);
    setStatusMessage(`Updated ${res.data.updatedCount} user(s).`);
    await loadUsers();
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    const target = deleteTarget;
    setIsDeleting(true);
    setActionError(null);
    setStatusMessage(null);

    const result = await deleteUserModule1(target.id);
    if (handleAuthError(result)) return;
    setIsDeleting(false);
    setDeleteTarget(null);
    if (!result.ok) {
      setActionError(formatUsersApiError(result, "Unable to delete user."));
      return;
    }
    setSelectedIds((prev) => prev.filter((id) => id !== target.id));
    setDeliveryWarning((prev) => (prev?.user.id === target.id ? null : prev));
    setStatusMessage(`${target.full_name} was deleted.`);
    await loadUsers();
  };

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


    const result = await updateUserModule1(targetUser.id, {
      active: nextActive,
    });
    if (handleAuthError(result)) return;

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

  if (!hasDirectoryBackend) {
    return <LocalAccessDirectory />;
  }

  return (
    <div className="space-y-4">
      <Module1AdminNav active="users" />

      <ConfirmDialog
        open={Boolean(pendingRoleChange)}
        title="Confirm role change"
        description={
          pendingRoleChange
            ? `Change ${pendingRoleChange.user.full_name}'s role from ${getRoleLabel(pendingRoleChange.user.role)} to ${getRoleLabel(pendingRoleChange.nextRole)}?`
            : ""
        }
        confirmLabel="Confirm role change"
        onCancel={() => setPendingRoleChange(null)}
        onConfirm={() => {
          if (pendingRoleChange) {
            const { user, nextRole } = pendingRoleChange;
            setPendingRoleChange(null);
            void executeRoleChange(user, nextRole);
          }
        }}
      />
      <ConfirmDialog
        open={pendingBulk !== null}
        title="Change selected users?"
        description={pendingBulk?.question ?? ""}
        confirmLabel="Apply change"
        tone={pendingBulk?.patch.active === false ? "danger" : "primary"}
        busy={isBulkSaving}
        onCancel={() => setPendingBulk(null)}
        onConfirm={() => void handleConfirmBulk()}
      />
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
              onClick={() => void loadUsers()}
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

          <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC]/60 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search users"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    showFirstPage();
                  }}
                  placeholder="Search name, email, username..."
                  className="rounded-lg border border-[#E2E8F0] bg-white pl-8 pr-3 py-1.5 text-xs text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(e) => {
                  setRoleFilter(e.target.value as AppRole | "all");
                  showFirstPage();
                }}
                className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
              >
                <option value="all">All roles</option>
                {ALL_ROLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as UserStatusFilter | "all");
                  showFirstPage();
                }}
                className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
              >
                <option value="all">All statuses</option>
                <option value="active">Active only</option>
                <option value="disabled">Disabled only</option>
                <option value="pending">Waiting for first sign-in</option>
              </select>
            </div>

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[#011F7B]">
                  {selectedIds.length} selected
                  {isSelectionTooBig && ` (choose up to ${MAX_BULK_USERS})`}
                </span>
                <button
                  type="button"
                  disabled={isSelectionTooBig}
                  onClick={() =>
                    setPendingBulk({
                      patch: { active: true },
                      question: `Enable ${selectedIds.length} user(s)? They will be able to sign in.`,
                    })
                  }
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                >
                  Enable selected
                </button>
                <button
                  type="button"
                  disabled={isSelectionTooBig}
                  onClick={() =>
                    setPendingBulk({
                      patch: { active: false },
                      question: `Disable ${selectedIds.length} user(s)? They will be signed out and cannot sign in.`,
                    })
                  }
                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Disable selected
                </button>
                <select
                  aria-label="Bulk role"
                  value={bulkRole}
                  onChange={(e) => setBulkRole(e.target.value as AppRole)}
                  className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A]"
                >
                  <RoleSelectOptions />
                </select>
                <button
                  type="button"
                  disabled={isSelectionTooBig}
                  onClick={() =>
                    setPendingBulk({
                      patch: { role: bulkRole },
                      question: `Change the role of ${selectedIds.length} user(s) to ${getRoleLabel(bulkRole)}?`,
                    })
                  }
                  className="rounded-lg bg-[#011F7B] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#154CB3]"
                >
                  Apply role
                </button>
              </div>
            )}
          </div>

        <p role="status" className="sr-only">
          {isLoading ? "Loading users" : `${users.length} users shown`}
        </p>

        {isLoading && users.length === 0 ? (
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
              onClick={() => void loadUsers()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-semibold text-[#011F7B] hover:border-[#154CB3]"
            >
              Retry
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#0F172A]">
              {filters
                ? "No users match these filters."
                : "No users provisioned yet."}
            </p>
            {!filters && (
              <p className="text-xs text-[#64748B]">
                Use Invite user to add administrators and owners.
              </p>
            )}
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-[#E2E8F0] text-left text-xs">
                <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                  <tr>
                    <th scope="col" className="px-3 py-3 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all visible users"
                        checked={
                          selectableUsers.length > 0 &&
                          selectableUsers.every((u) => selectedIds.includes(u.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedIds(selectableUsers.map((u) => u.id));
                          } else {
                            setSelectedIds([]);
                          }
                        }}
                      />
                    </th>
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
                    const isSelf = Boolean(selfId && user.id === selfId);
                    const isRowBusy = Boolean(busyUserIds[user.id]);
                    const inviteBadge = INVITE_STATUS_STYLE[user.invite_status];
                    const canResend =
                      user.active &&
                      user.invite_status !== "accepted" &&
                      user.must_change_password;

                    return (
                      <tr key={user.id} className="hover:bg-[#F8FAFC]/70">
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select ${user.full_name}`}
                            checked={selectedIds.includes(user.id)}
                            disabled={isSelf}
                            onChange={(e) => {
                              setSelectedIds((prev) =>
                                e.target.checked
                                  ? [...prev, user.id]
                                  : prev.filter((id) => id !== user.id)
                              );
                            }}
                          />
                        </td>
                        <td className="px-4 py-3 font-semibold text-[#0F172A] whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/dashboard/admin/users/${user.id}`}
                              className="text-[#011F7B] hover:underline"
                            >
                              {user.full_name}
                            </Link>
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
                            <RoleSelectOptions current={user.role} />
                          </select>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {user.is_admin ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B]">
                              <ShieldCheck className="h-3 w-3 text-[#011F7B]" aria-hidden="true" />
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

                            <button
                              type="button"
                              disabled={isSelf || isRowBusy}
                              title={
                                isSelf
                                  ? "You cannot delete your own account"
                                  : undefined
                              }
                              aria-label={`Delete ${user.full_name}`}
                              onClick={() => setDeleteTarget(user)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <nav
              aria-label="User list pages"
              className="px-5 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]"
            >
              <label className="flex items-center gap-2">
                Rows per page
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    showFirstPage();
                  }}
                  className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A]"
                >
                  {PAGE_SIZE_OPTIONS.map((size) => (
                    <option key={size} value={size}>
                      {size}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={pageNumber === 1 || isLoading}
                  onClick={showPreviousPage}
                  className="rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-3 py-1.5 font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                >
                  Previous
                </button>
                <span aria-live="polite">Page {pageNumber}</span>
                <button
                  type="button"
                  disabled={!nextCursor || isLoading}
                  onClick={showNextPage}
                  className="rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-3 py-1.5 font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/6 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                >
                  Next
                </button>
              </div>
            </nav>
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
                    setRole(event.target.value as AppRole)
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F8FAFC] disabled:text-[#64748B]"
                >
                  <RoleSelectOptions />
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
                    setRole(
                      event.target.checked ? "admin" : DEFAULT_ASSIGNABLE_ROLE,
                    )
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

      <ConfirmDialog
        open={deleteTarget !== null}
        tone="danger"
        title={`Delete ${deleteTarget?.full_name}?`}
        description={`This permanently removes the account for ${deleteTarget?.email}. It cannot be undone.`}
        confirmLabel="Delete account"
        busy={isDeleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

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

// ---------------------------------------------------------------------------
// Browser Session / Local Directory & Per-Module Access (01-15)
// ---------------------------------------------------------------------------

type ModulePresetKey = "all" | "core_domain" | "overview_only";

const MODULE_PRESETS: {
  key: ModulePresetKey;
  label: string;
  description: string;
  moduleIds: number[];
}[] = [
  {
    key: "all",
    label: "All 15",
    description: "Full access across modules 01–15",
    moduleIds: PLATFORMS_MODULES.map((m) => m.id),
  },
  {
    key: "core_domain",
    label: "Core + Domain (01–11)",
    description: "Overview, frameworks, and domain workspaces",
    moduleIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  },
  {
    key: "overview_only",
    label: "Overview Only",
    description: "Executive single-pane module 01 only",
    moduleIds: [1],
  },
];

const MANAGED_STATUS_STYLE: Record<
  ManagedUserStatus,
  { label: string; classes: string; dotClass: string }
> = {
  active: {
    label: "Active",
    classes: "border-emerald-200 bg-emerald-50 text-emerald-800",
    dotClass: "bg-emerald-600",
  },
  invited: {
    label: "Invited",
    classes: "border-[#154CB3]/25 bg-[#154CB3]/10 text-[#011F7B]",
    dotClass: "bg-[#154CB3]",
  },
  suspended: {
    label: "Suspended",
    classes: "border-red-200 bg-red-50 text-red-700",
    dotClass: "bg-red-600",
  },
};

const ROLE_LABEL_MAP: Record<ManagedUserRole, string> = {
  admin: "Admin",
  owner: "Owner",
  reviewer: "Reviewer",
  viewer: "Viewer",
  guest: "Guest",
};

interface LocalProvisionErrors {
  fullName?: string;
  email?: string;
  department?: string;
}

const CLAY_PILL_BASE =
  "shadow-[0_2px_6px_rgba(1,31,123,0.08),inset_0_1px_0_rgba(255,255,255,0.85)] transition-all duration-150";

const LocalAccessDirectory = memo(function LocalAccessDirectory() {
  const { state, commitState } = useAcadIQControlState();
  const { managedUsers, activePreviewUserId, accessPolicies } = state;

  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<ManagedUserRole | "all">("all");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<string | null>(null);

  // Provision / Invite modal state
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provFullName, setProvFullName] = useState("");
  const [provEmail, setProvEmail] = useState("");
  const [provDepartment, setProvDepartment] = useState("");
  const [provRole, setProvRole] = useState<ManagedUserRole>(
    DEFAULT_ASSIGNABLE_ROLE,
  );
  const [provPreset, setProvPreset] = useState<ModulePresetKey>("core_domain");
  const [provErrors, setProvErrors] = useState<LocalProvisionErrors>({});

  const activePreviewUser = useMemo(
    () => managedUsers.find((u) => u.id === activePreviewUserId) ?? null,
    [managedUsers, activePreviewUserId],
  );

  const selectedUser = useMemo(
    () => managedUsers.find((u) => u.id === selectedUserId) ?? null,
    [managedUsers, selectedUserId],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    return managedUsers.filter((user) => {
      if (roleFilter !== "all" && user.role !== roleFilter) {
        return false;
      }
      if (!normalizedQuery) {
        return true;
      }
      return (
        user.fullName.toLowerCase().includes(normalizedQuery) ||
        user.email.toLowerCase().includes(normalizedQuery) ||
        user.department.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [managedUsers, roleFilter, normalizedQuery]);

  const activeCount = useMemo(
    () => managedUsers.filter((u) => u.status === "active").length,
    [managedUsers],
  );

  const resetProvisionForm = useCallback(() => {
    setProvFullName("");
    setProvEmail("");
    setProvDepartment("");
    setProvRole(DEFAULT_ASSIGNABLE_ROLE);
    setProvPreset("core_domain");
    setProvErrors({});
  }, []);

  const closeProvisionModal = useCallback(() => {
    setProvisionOpen(false);
    resetProvisionForm();
  }, [resetProvisionForm]);

  useEffect(() => {
    if (!provisionOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeProvisionModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [provisionOpen, closeProvisionModal]);

  const handleTogglePreview = useCallback(
    (user: ManagedUserRecord) => {
      const isCurrentlyPreviewing = activePreviewUserId === user.id;
      const nextId = isCurrentlyPreviewing ? null : user.id;
      commitState(
        (prev) => ({
          ...prev,
          activePreviewUserId: nextId,
        }),
        {
          action: isCurrentlyPreviewing
            ? "Stopped live user access preview"
            : "Started live user access preview",
          target: `${user.fullName} (${ROLE_LABEL_MAP[user.role]})`,
        },
      );
      setLocalBanner(
        isCurrentlyPreviewing
          ? "Exited live user preview. Full admin access restored."
          : `Now previewing AcadIQ as ${user.fullName} (${user.allowedModuleIds.length} of 15 modules).`,
      );
    },
    [activePreviewUserId, commitState],
  );

  const handleStopPreview = useCallback(() => {
    commitState(
      (prev) => ({
        ...prev,
        activePreviewUserId: null,
      }),
      {
        action: "Stopped live user access preview",
        target: activePreviewUser?.fullName ?? "Preview Session",
      },
    );
    setLocalBanner("Exited live user preview. Full admin access restored.");
  }, [activePreviewUser, commitState]);

  const handleRoleChange = useCallback(
    (user: ManagedUserRecord, nextRole: ManagedUserRole) => {
      if (nextRole === user.role) {
        return;
      }
      const policyModules = accessPolicies[nextRole]?.allowedModuleIds ?? [1];
      commitState(
        (prev) => ({
          ...prev,
          managedUsers: prev.managedUsers.map((row) =>
            row.id === user.id
              ? {
                  ...row,
                  role: nextRole,
                  allowedModuleIds: [...policyModules],
                }
              : row,
          ),
        }),
        {
          action: `Updated user role to ${ROLE_LABEL_MAP[nextRole]}`,
          target: user.fullName,
        },
      );
      setLocalBanner(
        `Updated ${user.fullName} to ${ROLE_LABEL_MAP[nextRole]} (${policyModules.length} modules).`,
      );
    },
    [accessPolicies, commitState],
  );

  const handleToggleSuspend = useCallback(
    (user: ManagedUserRecord) => {
      const nextStatus: ManagedUserStatus =
        user.status === "suspended" ? "active" : "suspended";
      commitState(
        (prev) => ({
          ...prev,
          activePreviewUserId:
            nextStatus === "suspended" && prev.activePreviewUserId === user.id
              ? null
              : prev.activePreviewUserId,
          managedUsers: prev.managedUsers.map((row) =>
            row.id === user.id ? { ...row, status: nextStatus } : row,
          ),
        }),
        {
          action:
            nextStatus === "suspended"
              ? "Suspended local directory user"
              : "Activated local directory user",
          target: user.fullName,
        },
      );
      setLocalBanner(
        `${user.fullName} is now ${nextStatus === "suspended" ? "suspended" : "active"}.`,
      );
    },
    [commitState],
  );

  const handleToggleUserModule = useCallback(
    (user: ManagedUserRecord, moduleId: number) => {
      const hasModule = user.allowedModuleIds.includes(moduleId);
      const nextModuleIds = hasModule
        ? user.allowedModuleIds.filter((id) => id !== moduleId)
        : [...user.allowedModuleIds, moduleId].sort((a, b) => a - b);

      commitState(
        (prev) => ({
          ...prev,
          managedUsers: prev.managedUsers.map((row) =>
            row.id === user.id
              ? { ...row, allowedModuleIds: nextModuleIds }
              : row,
          ),
        }),
        {
          action: hasModule
            ? `Revoked module ${String(moduleId).padStart(2, "0")} access`
            : `Granted module ${String(moduleId).padStart(2, "0")} access`,
          target: user.fullName,
        },
      );
    },
    [commitState],
  );

  const handleApplyUserModules = useCallback(
    (user: ManagedUserRecord, moduleIds: number[], label: string) => {
      const sorted = [...moduleIds].sort((a, b) => a - b);
      commitState(
        (prev) => ({
          ...prev,
          managedUsers: prev.managedUsers.map((row) =>
            row.id === user.id ? { ...row, allowedModuleIds: sorted } : row,
          ),
        }),
        {
          action: `Applied module preset (${label})`,
          target: user.fullName,
        },
      );
      setLocalBanner(
        `Applied "${label}" (${sorted.length} modules) to ${user.fullName}.`,
      );
    },
    [commitState],
  );

  const handleProvisionSubmit = (event: FormEvent) => {
    event.preventDefault();
    const errors: LocalProvisionErrors = {};
    const trimmedName = provFullName.trim();
    const trimmedEmail = provEmail.trim();
    const trimmedDept = provDepartment.trim();

    if (trimmedName.length < 2 || trimmedName.length > 120) {
      errors.fullName = "Full name must be between 2 and 120 characters.";
    }
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      errors.email = "Enter a valid institutional email address.";
    }
    if (trimmedDept.length < 2) {
      errors.department = "Enter a department or cell name.";
    }

    if (Object.keys(errors).length > 0) {
      setProvErrors(errors);
      return;
    }

    const preset =
      MODULE_PRESETS.find((p) => p.key === provPreset) ?? MODULE_PRESETS[1];
    const newUser: ManagedUserRecord = {
      id: `usr-${Date.now().toString(36)}`,
      fullName: trimmedName,
      email: trimmedEmail,
      department: trimmedDept,
      role: provRole,
      status: "invited",
      allowedModuleIds: [...preset.moduleIds],
      lastActiveAt: null,
    };

    commitState(
      (prev) => ({
        ...prev,
        managedUsers: [newUser, ...prev.managedUsers],
      }),
      {
        action: `Provisioned local user (${ROLE_LABEL_MAP[provRole]})`,
        target: `${trimmedName} · ${preset.label}`,
      },
    );

    setLocalBanner(
      `Provisioned ${trimmedName} (${ROLE_LABEL_MAP[provRole]}) with ${preset.label} access.`,
    );
    closeProvisionModal();
  };

  const handleTogglePolicyModule = useCallback(
    (policyRole: ManagedUserRole, moduleId: number) => {
      const currentPolicy = accessPolicies[policyRole];
      const hasModule = currentPolicy.allowedModuleIds.includes(moduleId);
      const nextModules = hasModule
        ? currentPolicy.allowedModuleIds.filter((id) => id !== moduleId)
        : [...currentPolicy.allowedModuleIds, moduleId].sort((a, b) => a - b);

      commitState(
        (prev) => ({
          ...prev,
          accessPolicies: {
            ...prev.accessPolicies,
            [policyRole]: {
              ...prev.accessPolicies[policyRole],
              allowedModuleIds: nextModules,
            },
          },
        }),
        {
          action: `${hasModule ? "Removed" : "Added"} module ${String(moduleId).padStart(2, "0")} in role policy`,
          target: ROLE_LABEL_MAP[policyRole],
        },
      );
    },
    [accessPolicies, commitState],
  );

  const handleTogglePolicyCapability = useCallback(
    (policyRole: ManagedUserRole, field: "canEdit" | "canApprove") => {
      const currentValue = accessPolicies[policyRole][field];
      commitState(
        (prev) => ({
          ...prev,
          accessPolicies: {
            ...prev.accessPolicies,
            [policyRole]: {
              ...prev.accessPolicies[policyRole],
              [field]: !currentValue,
            },
          },
        }),
        {
          action: `Updated ${field === "canEdit" ? "Edit" : "Approve"} permission`,
          target: ROLE_LABEL_MAP[policyRole],
        },
      );
    },
    [accessPolicies, commitState],
  );

  return (
    <div className="space-y-6">
      {/* Live Preview Mode Banner */}
      {activePreviewUser && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FFBA09]/80 bg-[#FFBA09]/16 backdrop-blur-md px-5 py-3.5 shadow-[0_6px_20px_rgba(255,186,9,0.14)]"
        >
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#011F7B] text-[#FFBA09] shadow-sm"
            >
              <Eye className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#011F7B]">
                Live User Preview Active
              </p>
              <p className="text-sm font-semibold text-[#0F172A]">
                Viewing as {activePreviewUser.fullName}{" "}
                <span className="font-normal text-[#64748B]">
                  ({ROLE_LABEL_MAP[activePreviewUser.role]} &middot;{" "}
                  {activePreviewUser.allowedModuleIds.length} / 15 modules)
                </span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleStopPreview}
            className={`inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] ${CLAY_PILL_BASE}`}
          >
            <EyeOff className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
            Stop Preview
          </button>
        </div>
      )}

      {localBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#154CB3]/25 bg-white/80 backdrop-blur-md px-4 py-2.5 text-xs font-medium text-[#011F7B]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#154CB3]" aria-hidden="true" />
            {localBanner}
          </span>
          <button
            type="button"
            onClick={() => setLocalBanner(null)}
            className="text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Directory Card */}
      <Card accentColor="primary">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B]"
              aria-hidden="true"
            >
              <Users className="h-4 w-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Local Access Directory &amp; Module Permissions
                </h2>
                <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#64748B] tabular-nums">
                  {activeCount} / {managedUsers.length} active
                </span>
              </div>
              <p className="text-xs text-[#64748B]">
                Provision browser-session users, configure per-module access (01&ndash;15), and preview restricted views live
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              resetProvisionForm();
              setProvisionOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] ${CLAY_PILL_BASE}`}
          >
            <UserPlus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
            Provision User
          </button>
        </div>

        {/* Search & Role Filter Bar */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/70 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search directory users"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search by name, email, or department..."
              className="w-full rounded-xl border border-[#E2E8F0] bg-white/90 pl-9 pr-3 py-2 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
            />
          </div>

          <div
            role="group"
            aria-label="Filter users by role"
            className="flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              onClick={() => setRoleFilter("all")}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                roleFilter === "all"
                  ? `bg-[#011F7B] text-white ${CLAY_PILL_BASE}`
                  : "border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A]"
              }`}
            >
              All Roles
            </button>
            {ALL_ROLE_OPTIONS.map((opt) => {
              const isSelected = roleFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRoleFilter(opt.value)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition-colors ${
                    isSelected
                      ? `bg-[#154CB3] text-white ${CLAY_PILL_BASE}`
                      : "border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Users Table */}
        {filteredUsers.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#0F172A]">
              No matching directory users found.
            </p>
            <p className="text-xs text-[#64748B]">
              Clear your search filter or provision a new user to test module access.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E2E8F0] text-left text-xs">
              <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    User
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Department
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Role
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Module Access
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] bg-white/80">
                {filteredUsers.map((user) => {
                  const statusBadge = MANAGED_STATUS_STYLE[user.status];
                  const isPreviewing = activePreviewUserId === user.id;
                  const isDrawerOpen = selectedUserId === user.id;

                  return (
                    <tr
                      key={user.id}
                      className={`transition-colors ${
                        isPreviewing
                          ? "bg-[#FFBA09]/10"
                          : isDrawerOpen
                            ? "bg-[#154CB3]/5"
                            : "hover:bg-[#F8FAFC]/80"
                      }`}
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-[#0F172A]">
                          {user.fullName}
                        </div>
                        <div className="text-[11px] text-[#64748B]">
                          {user.email}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#0F172A] whitespace-nowrap">
                        {user.department}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <select
                          aria-label={`Role for ${user.fullName}`}
                          value={user.role}
                          onChange={(event) =>
                            handleRoleChange(
                              user,
                              event.target.value as ManagedUserRole,
                            )
                          }
                          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        >
                          <RoleSelectOptions current={user.role} />
                        </select>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadge.classes}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${statusBadge.dotClass}`}
                            aria-hidden="true"
                          />
                          {statusBadge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedUserId((prev) =>
                              prev === user.id ? null : user.id,
                            )
                          }
                          aria-expanded={isDrawerOpen}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                            isDrawerOpen
                              ? "border-[#011F7B] bg-[#011F7B] text-white"
                              : "border-[#154CB3]/25 bg-[#154CB3]/8 text-[#011F7B] hover:border-[#154CB3]/50"
                          }`}
                        >
                          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                          {user.allowedModuleIds.length} / 15 modules
                        </button>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={user.status === "suspended"}
                            title={
                              user.status === "suspended"
                                ? "Activate user before previewing"
                                : undefined
                            }
                            onClick={() => handleTogglePreview(user)}
                            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:cursor-not-allowed disabled:opacity-45 ${
                              isPreviewing
                                ? `bg-[#FFBA09] text-[#011F7B] ${CLAY_PILL_BASE}`
                                : "border border-[#154CB3]/30 bg-white text-[#011F7B] hover:border-[#154CB3] hover:bg-[#154CB3]/6"
                            }`}
                          >
                            {isPreviewing ? (
                              <>
                                <EyeOff className="h-3 w-3" aria-hidden="true" />
                                Stop Preview
                              </>
                            ) : (
                              <>
                                <Eye className="h-3 w-3" aria-hidden="true" />
                                Preview as User
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleSuspend(user)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              user.status === "suspended"
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                : "border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                            }`}
                          >
                            {user.status === "suspended" ? (
                              <>
                                <UserCheck className="h-3 w-3" aria-hidden="true" />
                                Activate
                              </>
                            ) : (
                              <>
                                <UserX className="h-3 w-3" aria-hidden="true" />
                                Suspend
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Interactive Module Access (01-15) Panel */}
      {selectedUser && (
        <Card
          accentColor="blue"
          className="bg-white/85 backdrop-blur-md border-[#154CB3]/25"
        >
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-semibold text-[#0F172A]">
                  Module Access (01&ndash;15) &mdash; {selectedUser.fullName}
                </h3>
                <span className="inline-flex items-center rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums">
                  {selectedUser.allowedModuleIds.length} / 15 enabled
                </span>
              </div>
              <p className="text-xs text-[#64748B]">
                {selectedUser.email} &middot; {selectedUser.department} &middot;{" "}
                {ROLE_LABEL_MAP[selectedUser.role]}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handleApplyUserModules(
                    selectedUser,
                    accessPolicies[selectedUser.role]?.allowedModuleIds ?? [1],
                    `${ROLE_LABEL_MAP[selectedUser.role]} Default`,
                  )
                }
                className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
              >
                Apply Role Default
              </button>
              <button
                type="button"
                onClick={() =>
                  handleApplyUserModules(
                    selectedUser,
                    PLATFORMS_MODULES.map((m) => m.id),
                    "All 15",
                  )
                }
                className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
              >
                Grant All 15
              </button>
              <button
                type="button"
                onClick={() =>
                  handleApplyUserModules(selectedUser, [1], "Overview Only")
                }
                className="rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0F172A] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
              >
                Overview Only
              </button>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                aria-label="Close module access panel"
                className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {PLATFORMS_MODULES.map((mod) => {
              const enabled = selectedUser.allowedModuleIds.includes(mod.id);
              return (
                <button
                  key={mod.id}
                  type="button"
                  aria-pressed={enabled}
                  onClick={() => handleToggleUserModule(selectedUser, mod.id)}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                    enabled
                      ? `border-[#154CB3]/40 bg-[#154CB3]/8 text-[#0F172A] ${CLAY_PILL_BASE}`
                      : "border-[#E2E8F0] bg-white/60 text-[#64748B] hover:border-[#154CB3]/25 hover:text-[#0F172A]"
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 w-7 shrink-0 items-center justify-center rounded-md font-mono text-[11px] font-bold tabular-nums ${
                        enabled
                          ? "bg-[#011F7B] text-[#FFBA09]"
                          : "bg-[#F8FAFC] text-[#64748B] border border-[#E2E8F0]"
                      }`}
                    >
                      {mod.code}
                    </span>
                    <span className="truncate text-xs font-semibold">
                      {mod.title}
                    </span>
                  </div>
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      enabled
                        ? "border-[#154CB3] bg-[#154CB3] text-white"
                        : "border-[#E2E8F0] bg-white text-transparent"
                    }`}
                  >
                    <Check className="h-3 w-3" />
                  </span>
                </button>
              );
            })}
          </div>
        </Card>
      )}

      {/* Role-to-Module Permission Policy Matrix */}
      <Card accentColor="gold">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#FFBA09]/60 bg-[#FFBA09]/18 text-[#011F7B]"
            >
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[#0F172A]">
                Role-to-Module Permission Policy
              </h3>
              <p className="text-xs text-[#64748B]">
                Default capability and workspace access matrix (01&ndash;15) applied when assigning roles
              </p>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-[#E2E8F0] text-left text-xs">
            <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#64748B]">
              <tr>
                <th scope="col" className="px-4 py-3 whitespace-nowrap">
                  Role
                </th>
                <th scope="col" className="px-3 py-3 text-center whitespace-nowrap">
                  Edit
                </th>
                <th scope="col" className="px-3 py-3 text-center whitespace-nowrap">
                  Approve
                </th>
                {PLATFORMS_MODULES.map((mod) => (
                  <th
                    key={mod.id}
                    scope="col"
                    title={mod.title}
                    className="px-2 py-3 text-center font-mono tabular-nums"
                  >
                    {mod.code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] bg-white/80">
              {ALL_ROLE_OPTIONS.map((opt) => {
                const policy = accessPolicies[opt.value];
                return (
                  <tr key={opt.value} className="hover:bg-[#F8FAFC]/80">
                    <td className="px-4 py-3 font-semibold text-[#0F172A] whitespace-nowrap">
                      <div>{opt.label}</div>
                      <div className="text-[11px] font-normal text-[#64748B] tabular-nums">
                        {policy.allowedModuleIds.length} / 15 modules
                      </div>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        aria-label={`${opt.label} can edit`}
                        aria-pressed={policy.canEdit}
                        onClick={() =>
                          handleTogglePolicyCapability(opt.value, "canEdit")
                        }
                        className={`inline-flex h-6 w-10 items-center justify-center rounded-full text-[10px] font-bold transition-colors ${
                          policy.canEdit
                            ? "bg-[#011F7B] text-white"
                            : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]"
                        }`}
                      >
                        {policy.canEdit ? "Yes" : "No"}
                      </button>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        aria-label={`${opt.label} can approve`}
                        aria-pressed={policy.canApprove}
                        onClick={() =>
                          handleTogglePolicyCapability(opt.value, "canApprove")
                        }
                        className={`inline-flex h-6 w-10 items-center justify-center rounded-full text-[10px] font-bold transition-colors ${
                          policy.canApprove
                            ? "bg-[#154CB3] text-white"
                            : "border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]"
                        }`}
                      >
                        {policy.canApprove ? "Yes" : "No"}
                      </button>
                    </td>
                    {PLATFORMS_MODULES.map((mod) => {
                      const allowed = policy.allowedModuleIds.includes(mod.id);
                      return (
                        <td key={mod.id} className="px-1.5 py-3 text-center">
                          <button
                            type="button"
                            aria-label={`${opt.label} access to ${mod.code} ${mod.title}`}
                            aria-pressed={allowed}
                            onClick={() =>
                              handleTogglePolicyModule(opt.value, mod.id)
                            }
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition-colors ${
                              allowed
                                ? "bg-[#154CB3]/14 text-[#011F7B] border border-[#154CB3]/30 hover:bg-[#154CB3]/25"
                                : "bg-[#F8FAFC] text-[#CBD5E1] border border-[#E2E8F0] hover:text-[#64748B]"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Provision Local User Modal */}
      {provisionOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 backdrop-blur-sm p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="provision-local-user-title"
            className="w-full max-w-lg rounded-2xl border border-white/80 bg-white/95 backdrop-blur-md shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#FFBA09]/60 bg-[#FFBA09]/20 text-[#011F7B]"
                >
                  <UserPlus className="h-4 w-4" />
                </span>
                <div>
                  <h3
                    id="provision-local-user-title"
                    className="text-base font-semibold text-[#0F172A]"
                  >
                    Provision Local User
                  </h3>
                  <p className="text-xs text-[#64748B]">
                    Add a user to the browser-session directory with initial module access (01&ndash;15).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeProvisionModal}
                aria-label="Close provision user dialog"
                className="rounded-md p-1 text-[#64748B] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={handleProvisionSubmit}
              className="p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="prov-full-name"
                    className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                  >
                    Full Name
                  </label>
                  <input
                    id="prov-full-name"
                    type="text"
                    required
                    value={provFullName}
                    onChange={(event) => setProvFullName(event.target.value)}
                    placeholder="Dr. Kavita Iyer"
                    className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                  {provErrors.fullName && (
                    <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                      {provErrors.fullName}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="prov-email"
                    className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                  >
                    Email
                  </label>
                  <input
                    id="prov-email"
                    type="email"
                    required
                    value={provEmail}
                    onChange={(event) => setProvEmail(event.target.value)}
                    placeholder="kavita.iyer@acadiq.edu"
                    className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                  {provErrors.email && (
                    <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                      {provErrors.email}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label
                    htmlFor="prov-department"
                    className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                  >
                    Department
                  </label>
                  <input
                    id="prov-department"
                    type="text"
                    required
                    value={provDepartment}
                    onChange={(event) => setProvDepartment(event.target.value)}
                    placeholder="School of Computing"
                    className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                  {provErrors.department && (
                    <p role="alert" className="mt-1 text-xs font-medium text-red-700">
                      {provErrors.department}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="prov-role"
                    className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                  >
                    Role
                  </label>
                  <select
                    id="prov-role"
                    value={provRole}
                    onChange={(event) =>
                      setProvRole(event.target.value as ManagedUserRole)
                    }
                    className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                  >
                    <RoleSelectOptions />
                  </select>
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                  Initial Module Access (01&ndash;15)
                </span>
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {MODULE_PRESETS.map((preset) => {
                    const selected = provPreset === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setProvPreset(preset.key)}
                        className={`rounded-xl border p-3 text-left transition-all ${
                          selected
                            ? `border-[#011F7B] bg-[#011F7B]/6 ${CLAY_PILL_BASE}`
                            : "border-[#E2E8F0] bg-white hover:border-[#154CB3]/40"
                        }`}
                      >
                        <div className="text-xs font-semibold text-[#0F172A]">
                          {preset.label}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={closeProvisionModal}
                  className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#64748B] hover:text-[#0F172A]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={`inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] ${CLAY_PILL_BASE}`}
                >
                  <UserPlus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                  Create User
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
});
