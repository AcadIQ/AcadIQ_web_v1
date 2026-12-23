"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  clearControlStateOnAuthChange,
  hydrateControlStateFromApi,
} from "@/lib/admin/controlStore";
import { fetchAuthMe, type AuthMeResponse } from "@/lib/api/auth";
import { isUsingMockBackend } from "@/lib/api/module1";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  getMockSession,
  mockGetMe,
  mockLogout,
  subscribeMockSession,
} from "@/lib/mock/module1MockServer";
import {
  readSessionIdentity,
  writeSessionIdentity,
} from "@/lib/session/sessionIdentity";
import {
  getSupabaseClient,
  getSupabaseSession,
  signOutSupabaseSession,
} from "@/lib/supabase/client";

export type Module1Role = "admin" | "owner" | "reviewer" | "viewer" | "guest";

export type RequireSessionStatus =
  | "loading"
  | "unauthenticated"
  | "must_change_password"
  | "forbidden_admin"
  | "forbidden_role"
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
}

const INITIAL_STATE: RequireSessionState = {
  status: "loading",
  me: null,
  accessToken: null,
  email: null,
  username: null,
  role: null,
  error: null,
};

export function resolveModule1Role(me: AuthMeResponse | null): Module1Role {
  if (!me) return "viewer";
  if (me.is_admin || me.role === "admin") return "admin";
  if (me.role === "owner") return "owner";
  if (me.role === "reviewer") return "reviewer";
  if (me.role === "guest") return "guest";
  return "viewer";
}

export function getRoleHomePath(role: Module1Role | null): string {
  if (role === "admin") return "/dashboard/admin";
  return "/home";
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

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  const allowedKey = allowedRoles ? allowedRoles.join(",") : "";

  const verifySession = useCallback(async () => {
    const runId = ++runIdRef.current;
    const isStale = () => !mountedRef.current || runIdRef.current !== runId;

    if (isUsingMockBackend()) {
      const mockSession = getMockSession();
      if (isStale()) return;

      if (!mockSession?.accessToken) {
        if (readSessionIdentity() !== null) {
          clearControlStateOnAuthChange();
        }
        setState({
          ...INITIAL_STATE,
          status: "unauthenticated",
        });
        routerRef.current.replace("/login");
        return;
      }

      const meResult = await mockGetMe(mockSession.accessToken);
      if (isStale()) return;

      if (!meResult.ok || !meResult.data) {
        await mockLogout();
        if (isStale()) return;
        setState({
          ...INITIAL_STATE,
          status: "unauthenticated",
          error: meResult.error ?? "Session expired.",
        });
        const reason = meResult.errorCode ? `?reason=${encodeURIComponent(meResult.errorCode)}` : "";
        routerRef.current.replace(`/login${reason}`);
        return;
      }

      const me = meResult.data;
      const role = resolveModule1Role(me);
      const identity = `${me.user_id}`;
      const prevIdentity = readSessionIdentity();
      if (prevIdentity !== identity) {
        if (prevIdentity !== null) {
          clearControlStateOnAuthChange();
        }
        writeSessionIdentity(identity);
      }

      if (me.must_change_password === true) {
        setState({
          status: "must_change_password",
          me,
          accessToken: mockSession.accessToken,
          email: me.email,
          username: me.username ?? null,
          role,
          error: null,
        });
        return;
      }

      if (requireAdmin && role !== "admin") {
        setState({
          status: "forbidden_admin",
          me,
          accessToken: mockSession.accessToken,
          email: me.email,
          username: me.username ?? null,
          role,
          error: "Administrator access is required.",
        });
        routerRef.current.replace("/access-denied?reason=admin_required");
        return;
      }

      if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(role)) {
        setState({
          status: "forbidden_role",
          me,
          accessToken: mockSession.accessToken,
          email: me.email,
          username: me.username ?? null,
          role,
          error: "Your role does not have access to this page.",
        });
        routerRef.current.replace("/access-denied?reason=role_forbidden");
        return;
      }

      setState({
        status: "authenticated",
        me,
        accessToken: mockSession.accessToken,
        email: me.email,
        username: me.username ?? null,
        role,
        error: null,
      });
      return;
    }

    const session = await getSupabaseSession();
    if (isStale()) {
      return;
    }

    if (!session?.access_token) {
      if (readSessionIdentity() !== null) {
        clearControlStateOnAuthChange();
      }
      setState({
        status: "unauthenticated",
        me: null,
        accessToken: null,
        email: null,
        username: null,
        role: null,
        error: null,
      });
      routerRef.current.replace("/login");
      return;
    }

    const accessToken = session.access_token;
    const apiBaseUrl = getApiBaseUrl();

    if (!apiBaseUrl) {
      const userId = session.user?.id ?? null;
      if (userId) {
        const prevIdentity = readSessionIdentity();
        if (prevIdentity !== userId) {
          if (prevIdentity !== null) {
            clearControlStateOnAuthChange();
          }
          writeSessionIdentity(userId);
        }
      }

      if (requireAdmin) {
        setState({
          status: "forbidden_admin",
          me: null,
          accessToken,
          email: session.user?.email ?? null,
          username: null,
          role: "viewer",
          error: "Admin access verification requires NEXT_PUBLIC_API_BASE_URL.",
        });
        routerRef.current.replace("/access-denied?reason=admin_required");
        return;
      }

      setState({
        status: "authenticated",
        me: null,
        accessToken,
        email: session.user?.email ?? null,
        username: null,
        role: "viewer",
        error: null,
      });
      return;
    }

    const meResult = await fetchAuthMe(accessToken);
    if (isStale()) {
      return;
    }

    if (!meResult.ok || !meResult.data) {
      if (meResult.status === 401) {
        await signOutSupabaseSession();
        if (isStale()) {
          return;
        }
        setState({
          status: "unauthenticated",
          me: null,
          accessToken: null,
          email: null,
          username: null,
          role: null,
          error: meResult.error ?? "Session expired.",
        });
        routerRef.current.replace("/login");
        return;
      }

      if (meResult.status === 403) {
        const code = meResult.errorCode;
        if (code === "password_change_required") {
          setState({
            status: "must_change_password",
            me: null,
            accessToken,
            email: session.user?.email ?? null,
            username: null,
            role: null,
            error: null,
          });
          return;
        }

        await signOutSupabaseSession();
        if (isStale()) {
          return;
        }
        setState({
          status: "unauthenticated",
          me: null,
          accessToken: null,
          email: null,
          username: null,
          role: null,
          error: meResult.error ?? "Access denied.",
        });
        if (code === "account_inactive" || code === "temp_password_expired") {
          routerRef.current.replace(`/login?reason=${encodeURIComponent(code)}`);
        } else {
          routerRef.current.replace("/login");
        }
        return;
      }

      setState({
        status: "unauthenticated",
        me: null,
        accessToken: null,
        email: null,
        username: null,
        role: null,
        error: meResult.error ?? "Unable to verify session.",
      });
      routerRef.current.replace("/login");
      return;
    }

    const me = meResult.data;
    const role = resolveModule1Role(me);
    const identity = `${me.user_id}`;
    const prevIdentity = readSessionIdentity();
    if (prevIdentity !== identity) {
      if (prevIdentity !== null) {
        clearControlStateOnAuthChange();
      }
      writeSessionIdentity(identity);
      void hydrateControlStateFromApi(accessToken);
    }

    if (me.must_change_password === true) {
      setState({
        status: "must_change_password",
        me,
        accessToken,
        email: me.email,
        username: me.username ?? null,
        role,
        error: null,
      });
      return;
    }

    if (requireAdmin && !me.is_admin) {
      setState({
        status: "forbidden_admin",
        me,
        accessToken,
        email: me.email,
        username: me.username ?? null,
        role,
        error: "Administrator access is required.",
      });
      routerRef.current.replace("/access-denied?reason=admin_required");
      return;
    }

    if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(role)) {
      setState({
        status: "forbidden_role",
        me,
        accessToken,
        email: me.email,
        username: me.username ?? null,
        role,
        error: "Your role does not have access to this page.",
      });
      routerRef.current.replace("/access-denied?reason=role_forbidden");
      return;
    }

    setState({
      status: "authenticated",
      me,
      accessToken,
      email: me.email,
      username: me.username ?? null,
      role,
      error: null,
    });
  }, [requireAdmin, allowedKey]);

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
        setState({
          status: "unauthenticated",
          me: null,
          accessToken: null,
          email: null,
          username: null,
          role: null,
          error: null,
        });
        routerRef.current.replace("/login");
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
    refresh: verifySession,
  };
}
