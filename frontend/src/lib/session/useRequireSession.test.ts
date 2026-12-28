import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTROL_STORAGE_KEY,
  createDefaultControlState,
  writeStoredControlState,
} from "@/lib/admin/controlStore";
import {
  SESSION_IDENTITY_STORAGE_KEY,
  readSessionIdentity,
  writeSessionIdentity,
} from "@/lib/session/sessionIdentity";
import { useRequireSession } from "@/lib/session/useRequireSession";

const mockReplace = vi.fn();
const mockGetSupabaseSession = vi.fn();
const mockGetSupabaseClient = vi.fn();
const mockSignOutSupabaseSession = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: mockReplace,
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/client")>(
    "@/lib/supabase/client",
  );
  return {
    ...actual,
    getSupabaseClient: () => mockGetSupabaseClient(),
    getSupabaseSession: () => mockGetSupabaseSession(),
    signOutSupabaseSession: () => mockSignOutSupabaseSession(),
  };
});

describe("useRequireSession", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    window.localStorage.clear();
    mockReplace.mockReset();
    mockGetSupabaseSession.mockReset();
    mockGetSupabaseClient.mockReturnValue(null);
    mockSignOutSupabaseSession.mockReset();
    mockSignOutSupabaseSession.mockResolvedValue(undefined);
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("asks a visitor without a session to sign in", async () => {
    mockGetSupabaseSession.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useRequireSession());

    await waitFor(() => {
      expect(result.current.status).toBe("unauthenticated");
    });
    expect(mockReplace).toHaveBeenCalledWith("/sign-in-required");
  });

  it("returns must_change_password when /api/v1/auth/me reports must_change_password: true", async () => {
    mockGetSupabaseSession.mockResolvedValueOnce({
      access_token: "fake-jwt-1",
      user: { id: "u-1", email: "alice@example.edu" },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user_id: "u-1",
          institution_name: "Christ University",
          full_name: "Alice Doe",
          username: "alice.doe",
          email: "alice@example.edu",
          role: "viewer",
          is_admin: false,
          active: true,
          must_change_password: true,
          permissions: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { result } = renderHook(() => useRequireSession());

    await waitFor(() => {
      expect(result.current.status).toBe("must_change_password");
    });
    expect(result.current.email).toBe("alice@example.edu");
    expect(result.current.username).toBe("alice.doe");
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("sends non-admin users to the access-denied page when requireAdmin is true", async () => {
    mockGetSupabaseSession.mockResolvedValueOnce({
      access_token: "fake-jwt-viewer",
      user: { id: "u-2", email: "viewer@example.edu" },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user_id: "u-2",
          institution_name: "Christ University",
          full_name: "Viewer User",
          email: "viewer@example.edu",
          role: "viewer",
          is_admin: false,
          active: true,
          must_change_password: false,
          permissions: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { result } = renderHook(() =>
      useRequireSession({ requireAdmin: true }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe("forbidden_admin");
    });
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/access-denied?reason=admin_required");
    });
  });

  it("signs out and shows the session-expired page on 401 from /api/v1/auth/me", async () => {
    mockGetSupabaseSession.mockResolvedValueOnce({
      access_token: "expired-jwt",
      user: { id: "u-3", email: "alice@example.edu" },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: "unauthorized", message: "expired" }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { result } = renderHook(() => useRequireSession());

    await waitFor(() => {
      expect(result.current.status).toBe("unauthenticated");
    });
    expect(mockSignOutSupabaseSession).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith("/session-expired");
  });

  it("signs out and shows the matching page on 403 account_inactive or temp_password_expired", async () => {
    mockGetSupabaseSession
      .mockResolvedValueOnce({
        access_token: "jwt-a",
        user: { id: "u-4", email: "a@example.edu" },
      })
      .mockResolvedValueOnce({
        access_token: "jwt-b",
        user: { id: "u-5", email: "b@example.edu" },
      });

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: "account_inactive", message: "disabled" }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "temp_password_expired",
            message: "expired",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      );

    const { result: first } = renderHook(() => useRequireSession());
    await waitFor(() => {
      expect(first.current.status).toBe("unauthenticated");
    });
    expect(mockReplace).toHaveBeenCalledWith("/account-disabled");

    const { result: second } = renderHook(() => useRequireSession());
    await waitFor(() => {
      expect(second.current.status).toBe("unauthenticated");
    });
    expect(mockReplace).toHaveBeenCalledWith(
      "/password-expired",
    );
  });

  it("clears acadiq_control_state_v1 when user identity changes", async () => {
    const prevState = createDefaultControlState();
    prevState.overview.institutionName = "Old University";
    writeStoredControlState(prevState, false);
    writeSessionIdentity("old-user");

    mockGetSupabaseSession.mockResolvedValueOnce({
      access_token: "new-user-jwt",
      user: { id: "new-user", email: "new@example.edu" },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user_id: "new-user",
          institution_name: "New College",
          full_name: "New User",
          email: "new@example.edu",
          role: "admin",
          is_admin: true,
          active: true,
          must_change_password: false,
          permissions: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const { result } = renderHook(() =>
      useRequireSession({ requireAdmin: true }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe("authenticated");
    });

    expect(result.current.me?.institution_name).toBe("New College");
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).toBeNull();
    expect(readSessionIdentity()).toBe("new-user");
    expect(window.localStorage.getItem(SESSION_IDENTITY_STORAGE_KEY)).toBe(
      "new-user",
    );
  });

  it("keeps the person signed in and offers a retry when the server fails", async () => {
    mockGetSupabaseSession.mockResolvedValue({
      access_token: "jwt",
      user: { id: "u-1", email: "a@example.edu" },
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "internal", message: "Try later." }), {
        status: 500,
        headers: { "X-Request-Id": "req-9" },
      }),
    );
    const { result } = renderHook(() => useRequireSession());
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.referenceCode).toBe("req-9");
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockSignOutSupabaseSession).not.toHaveBeenCalled();
  });

  it("remembers the page when sending someone to sign in", async () => {
    window.history.replaceState(null, "", "/profile");
    mockGetSupabaseSession.mockResolvedValueOnce(null);
    renderHook(() => useRequireSession());
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/sign-in-required?next=%2Fprofile"),
    );
    window.history.replaceState(null, "", "/");
  });

  it("does not check the session again when allowedRoles is a new array each render", async () => {
    mockGetSupabaseSession.mockResolvedValue(null);
    const { rerender } = renderHook(() =>
      useRequireSession({ allowedRoles: ["admin", "owner"] }),
    );
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    rerender();
    rerender();
    expect(mockGetSupabaseSession).toHaveBeenCalledTimes(1);
  });

  it("shows the code of the refusal the server recorded", async () => {
    mockGetSupabaseSession.mockResolvedValueOnce({
      access_token: "jwt-owner",
      user: { id: "u-9", email: "o@example.edu" },
    });
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user_id: "u-9", email: "o@example.edu", role: "owner", is_admin: false,
            active: true, must_change_password: false, permissions: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json", "X-Request-Id": "OKAY11" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "forbidden" }), {
          status: 403,
          headers: { "Content-Type": "application/json", "X-Request-Id": "DENY22" },
        }),
      );

    renderHook(() => useRequireSession({ requireAdmin: true }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith("/access-denied?reason=admin_required&ref=DENY22");
    });
    expect(String(fetchSpy.mock.calls.at(-1)?.[0])).toContain("/api/v1/admin/users");
  });
});
