import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTROL_STORAGE_KEY,
  createDefaultControlState,
  resetControlCache,
  writeStoredControlState,
} from "@/lib/admin/controlStore";
import * as controlStore from "@/lib/admin/controlStore";
import {
  SESSION_IDENTITY_STORAGE_KEY,
  writeSessionIdentity,
} from "@/lib/session/sessionIdentity";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  getSupabaseUser,
  isSupabaseConfigured,
  signOutSupabaseSession,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";

const mockAuthGetSession = vi.fn();
const mockAuthOnAuthStateChange = vi.fn();
const mockAuthSignOut = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getSession: (...args: unknown[]) => mockAuthGetSession(...args),
      onAuthStateChange: (...args: unknown[]) =>
        mockAuthOnAuthStateChange(...args),
      signOut: (...args: unknown[]) => mockAuthSignOut(...args),
    },
  }),
}));

describe("supabase browser client", () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  beforeEach(() => {
    window.localStorage.clear();
    resetControlCache();
    mockAuthGetSession.mockReset();
    mockAuthOnAuthStateChange.mockReset();
    mockAuthSignOut.mockReset();
    mockAuthSignOut.mockResolvedValue({ error: null });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalUrl === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    }
    if (originalKey === undefined) {
      delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    } else {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = originalKey;
    }
    // Force client cache reset when env vars are restored.
    getSupabaseClient();
  });

  it("returns null safely when Supabase env vars are missing", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    await expect(getSupabaseAccessToken()).resolves.toBeNull();
    await expect(getSupabaseUser()).resolves.toBeNull();
  });

  it("treats placeholder .env.example values as unconfigured", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY =
      "YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY";

    expect(isSupabaseConfigured()).toBe(false);
    expect(getSupabaseClient()).toBeNull();
    await expect(getSupabaseAccessToken()).resolves.toBeNull();
  });

  it("signOutSupabaseSession clears acadiq_control_state_v1 and session identity", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fake-anon-key";

    const state = createDefaultControlState();
    state.overview.institutionName = "Tenant A";
    writeStoredControlState(state, false);
    writeSessionIdentity("user-a:tenant-a");

    await signOutSupabaseSession();

    expect(mockAuthSignOut).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(SESSION_IDENTITY_STORAGE_KEY)).toBeNull();
  });

  it("clears control state and triggers re-hydration when active user ID changes on onAuthStateChange", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://demo-project.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "fake-anon-key";

    let authCallback:
      | ((event: string, session: unknown) => void)
      | undefined;

    mockAuthGetSession.mockResolvedValueOnce({
      data: {
        session: {
          access_token: "token-user-1",
          user: { id: "user-1", email: "user1@example.edu" },
        },
      },
      error: null,
    });
    mockAuthOnAuthStateChange.mockImplementationOnce(
      (cb: (event: string, session: unknown) => void) => {
        authCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    );

    const hydrateSpy = vi
      .spyOn(controlStore, "hydrateControlStateFromApi")
      .mockResolvedValue(undefined);
    const clearSpy = vi.spyOn(controlStore, "clearControlStateOnAuthChange");

    const { result, unmount } = renderHook(() => useSupabaseAuthStatus());

    await waitFor(() => {
      expect(result.current.email).toBe("user1@example.edu");
    });
    expect(hydrateSpy).toHaveBeenCalledWith("token-user-1");

    const staleState = createDefaultControlState();
    staleState.overview.institutionName = "User 1 Tenant";
    writeStoredControlState(staleState, false);

    act(() => {
      authCallback?.("SIGNED_IN", {
        access_token: "token-user-2",
        user: { id: "user-2", email: "user2@example.edu" },
      });
    });

    await waitFor(() => {
      expect(result.current.email).toBe("user2@example.edu");
    });
    expect(clearSpy).toHaveBeenCalled();
    expect(window.localStorage.getItem(CONTROL_STORAGE_KEY)).toBeNull();
    expect(hydrateSpy).toHaveBeenCalledWith("token-user-2");
    unmount();
  });
});
