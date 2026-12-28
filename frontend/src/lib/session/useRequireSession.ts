"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  clearControlStateOnAuthChange,
} from "@/lib/admin/controlStore";
import { fetchAuthMe, type AuthMeResponse } from "@/lib/api/auth";
import { isUsingMockBackend } from "@/lib/api/module1";
import { getApiBaseUrl } from "@/lib/api/overview";
import { apiRequest } from "@/lib/api/request";
import {
  getMockSession,
  mockGetMe,
  mockLogout,
  subscribeMockSession,
} from "@/lib/mock/module1MockServer";
import {
  buildLoginPath,
  buildStatusPath,
  getRefusalPath,
  getRoleHomePath,
  type Module1Role,
} from "@/lib/session/sessionRedirect";
import {
  readSessionIdentity,
  writeSessionIdentity,
} from "@/lib/session/sessionIdentity";
import {
  getSupabaseClient,
  getSupabaseSession,
  signOutSupabaseSession,
} from "@/lib/supabase/client";

export { getRoleHomePath, type Module1Role };

export type RequireSessionStatus =
  | "loading"
  | "unauthenticated"
  | "must_change_password"
  | "forbidden_admin"
  | "forbidden_role"
  /** The session could not be checked (server or network trouble). Try again. */
  | "error"
  | "authenticated";

export interface UseRequireSessionOptions {
  requireAdmin?: boolean;
  allowedRoles?: Module1Role[];
}

export interface UseRequireSessionResult {
  status: RequireSessionStatus;
  me: AuthMeResponse | null;
  accessToken: string | null;
  email: string | null;
  username: string | null;
  role: Module1Role | null;
  error: string | null;
  /** Support code for `error`, when the server sent one. */
  referenceCode?: string | null;
  /** True when `error` means the server could not be reached at all. */
  offline?: boolean;
  refresh: () => Promise<void>;
}

interface RequireSessionState {
  status: RequireSessionStatus;
  me: AuthMeResponse | null;
  accessToken: string | null;
  email: string | null;
  username: string | null;
  role: Module1Role | null;
  error: string | null;
  referenceCode: string | null;
  offline: boolean;
}

const INITIAL_STATE: RequireSessionState = {
  status: "loading",
  me: null,
  accessToken: null,
  email: null,
  username: null,
  role: null,
  error: null,
  referenceCode: null,
  offline: false,
};

export function resolveModule1Role(me: AuthMeResponse | null): Module1Role {
  if (!me) return "viewer";
  if (me.is_admin || me.role === "admin") return "admin";
  if (me.role === "owner") return "owner";
  if (me.role === "reviewer") return "reviewer";
  if (me.role === "guest") return "guest";
  return "viewer";
}

async function recordRefusal(accessToken: string): Promise<string | undefined> {
  try {
    const result = await apiRequest("/api/v1/admin/users?limit=1", { accessToken });
    return result.status === 403 ? result.referenceCode : undefined;
  } catch {
    return undefined;
  }
}

/** Records who is signed in and drops data cached for the previous user. */
function rememberIdentity(userId: string): void {
  const previous = readSessionIdentity();
  if (previous === userId) return;
  if (previous !== null) {
    clearControlStateOnAuthChange();
  }
  writeSessionIdentity(userId);
}

/**
 * Enforces an authenticated session (either Supabase+Go API or non-production
 * Module 1 mock server) and verifies `/api/v1/auth/me`, including
 * `must_change_password` gating, admin/role enforcement, and per-user cache isolation.
 */
export function useRequireSession(
  options: UseRequireSessionOptions = {},
): UseRequireSessionResult {
  const { requireAdmin = false, allowedRoles } = options;
  const router = useRouter();
  const routerRef = useRef(router);
  const [state, setState] = useState<RequireSessionState>(INITIAL_STATE);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const wasSignedInRef = useRef(false);

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const allowedKey = allowedRoles ? allowedRoles.join(",") : "";

  const verifySession = useCallback(async () => {
    const runId = ++runIdRef.current;
    const isStale = () => !mountedRef.current || runIdRef.current !== runId;
    const isMock = isUsingMockBackend();

    const leave = (path: string, error: string | null = null) => {
      setState({ ...INITIAL_STATE, status: "unauthenticated", error });
      routerRef.current.replace(path);
    };

    const session = isMock ? null : await getSupabaseSession();
    if (isStale()) return;
    const accessToken = isMock
      ? getMockSession()?.token
      : session?.access_token;

    if (!accessToken) {
      if (readSessionIdentity() !== null) {
        clearControlStateOnAuthChange();
      }
      // Someone who just signed out goes to sign-in; a visitor is told why.
      leave(wasSignedInRef.current ? buildLoginPath() : buildStatusPath("sign-in-required"));
      return;
    }
    wasSignedInRef.current = true;

    if (!isMock && !getApiBaseUrl()) {
      const userId = session?.user?.id;
      if (userId) rememberIdentity(userId);
      setState({
        ...INITIAL_STATE,
        status: requireAdmin ? "forbidden_admin" : "authenticated",
        accessToken,
        email: session?.user?.email ?? null,
        role: "viewer",
        error: requireAdmin
          ? "Admin access verification requires NEXT_PUBLIC_API_BASE_URL."
          : null,
      });
      if (requireAdmin) {
        routerRef.current.replace("/access-denied?reason=admin_required");
      }
      return;
    }

    const meResult = isMock ? await mockGetMe() : await fetchAuthMe(accessToken);
    if (isStale()) return;

    if (!meResult.ok || !meResult.data) {
      const { status, errorCode } = meResult;
      if (errorCode === "password_change_required") {
        setState({
          ...INITIAL_STATE,
          status: "must_change_password",
          accessToken,
          email: session?.user?.email ?? null,
        });
        return;
      }
      if (status === 401 || status === 403) {
        await (isMock ? mockLogout() : signOutSupabaseSession());
        if (isStale()) return;
        leave(
          getRefusalPath(meResult) ?? buildLoginPath(),
          meResult.error ?? "Session expired.",
        );
        return;
      }
      // The session itself may be fine, so keep it and any page already open.
      setState((prev) =>
        prev.status === "authenticated"
          ? prev
          : {
              ...INITIAL_STATE,
              status: "error",
              error: meResult.error ?? "Unable to verify session.",
              referenceCode: meResult.referenceCode ?? null,
              offline: !meResult.status,
            },
      );
      return;
    }

    const me = meResult.data;
    const role = resolveModule1Role(me);
    rememberIdentity(me.user_id);

    const verified: RequireSessionState = {
      status: "authenticated",
      me,
      accessToken,
      email: me.email,
      username: me.username ?? null,
      role,
      error: null,
      referenceCode: null,
      offline: false,
    };

    if (me.must_change_password === true) {
      setState({ ...verified, status: "must_change_password" });
      return;
    }

    const allowed = allowedKey ? allowedKey.split(",") : [];
    const isAdminRequired = requireAdmin && role !== "admin";
    if (isAdminRequired || (allowed.length > 0 && !allowed.includes(role))) {
      setState({
        ...verified,
        status: isAdminRequired ? "forbidden_admin" : "forbidden_role",
        error: isAdminRequired
          ? "Administrator access is required."
          : "Your role does not have access to this page.",
      });
      // Ask the server for the admin screen's data. It refuses and records the
      // refusal, and the code shown is the one in that record.
      const code =
        isAdminRequired && !isMock ? await recordRefusal(accessToken) : undefined;
      if (isStale()) return;
      const reference = code ? `&ref=${encodeURIComponent(code)}` : "";
      routerRef.current.replace(
        `/access-denied?reason=${isAdminRequired ? "admin_required" : "role_forbidden"}${reference}`,
      );
      return;
    }

    setState(verified);
  }, [requireAdmin, allowedKey]);

  // Next keeps pages alive after navigating away. If someone else has signed in
  // since, drop the previous person's page before it is painted again.
  const shownUserId = state.me?.user_id;
  useLayoutEffect(() => {
    if (!shownUserId || shownUserId === readSessionIdentity()) return;
    queueMicrotask(() => setState(INITIAL_STATE));
  }, [shownUserId]);

  useEffect(() => {
    mountedRef.current = true;
    void Promise.resolve().then(() => {
      if (mountedRef.current) {
        void verifySession();
      }
    });

    if (isUsingMockBackend()) {
      const unsubscribe = subscribeMockSession(() => {
        if (!mountedRef.current) return;
        void verifySession();
      });
      return () => {
        mountedRef.current = false;
        unsubscribe();
      };
    }

    const client = getSupabaseClient();
    const subscription = client?.auth.onAuthStateChange((_event, session) => {
      if (!mountedRef.current) {
        return;
      }
      if (!session) {
        clearControlStateOnAuthChange();
        setState({ ...INITIAL_STATE, status: "unauthenticated" });
        routerRef.current.replace(buildLoginPath());
        return;
      }
      void verifySession();
    }).data.subscription;

    return () => {
      mountedRef.current = false;
      subscription?.unsubscribe();
    };
  }, [verifySession]);

  return {
    status: state.status,
    me: state.me,
    accessToken: state.accessToken,
    email: state.email,
    username: state.username,
    role: state.role,
    error: state.error,
    referenceCode: state.referenceCode,
    offline: state.offline,
    refresh: verifySession,
  };
}
