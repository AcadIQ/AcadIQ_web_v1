import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangePasswordView } from "@/components/auth/ChangePasswordView";

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRefresh = vi.fn();
const mockSetSession = vi.fn();
const mockSignOutSupabaseSession = vi.fn();
const mockHydrateControlStateFromApi = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: mockRefresh,
  }),
}));

vi.mock("@/lib/admin/controlStore", async () => {
  const actual = await vi.importActual<
    typeof import("@/lib/admin/controlStore")
  >("@/lib/admin/controlStore");
  return {
    ...actual,
    hydrateControlStateFromApi: (...args: unknown[]) =>
      mockHydrateControlStateFromApi(...args),
  };
});

vi.mock("@/lib/supabase/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/client")>(
    "@/lib/supabase/client",
  );
  return {
    ...actual,
    getSupabaseClient: () => ({
      auth: {
        setSession: mockSetSession,
      },
    }),
    signOutSupabaseSession: () => mockSignOutSupabaseSession(),
  };
});

describe("ChangePasswordView", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    mockPush.mockReset();
    mockReplace.mockReset();
    mockRefresh.mockReset();
    mockSetSession.mockReset();
    mockSetSession.mockResolvedValue({ data: { session: null }, error: null });
    mockSignOutSupabaseSession.mockReset();
    mockSignOutSupabaseSession.mockResolvedValue(undefined);
    mockHydrateControlStateFromApi.mockReset();
    mockHydrateControlStateFromApi.mockResolvedValue(undefined);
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

  it("updates live checklist and strength meter as user types and toggles password visibility", () => {
    render(
      <ChangePasswordView
        accessToken="fake-temp-jwt"
        email="alice@example.edu"
        username="alice.iqac"
        tempPassword="Fake-Temp-Pass-0000"
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Set your new password" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Weak")).toBeInTheDocument();

    const newPwdInput = screen.getByLabelText("New Password") as HTMLInputElement;
    const confirmInput = screen.getByLabelText(
      "Confirm Password",
    ) as HTMLInputElement;

    fireEvent.change(newPwdInput, {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.change(confirmInput, {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });

    expect(
      screen.getByLabelText("Password strength: Strong"),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show new password" }));
    expect(newPwdInput.type).toBe("text");
    fireEvent.click(
      screen.getByRole("button", { name: "Show confirm password" }),
    );
    expect(confirmInput.type).toBe("text");
  });

  it("displays inline weak_password reasons on 400 response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "weak_password",
          message: "password does not meet policy requirements",
          reasons: ["min_length_12", "contains_email_local_part"],
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(
      <ChangePasswordView
        accessToken="fake-temp-jwt"
        email="alice@example.edu"
      />,
    );

    fireEvent.change(screen.getByLabelText("New Password"), {
      target: { value: "alice123" },
    });
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "alice123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        "Password must be at least 12 characters long.",
      );
      expect(alert).toHaveTextContent(
        "Password must not contain your email address or local part.",
      );
    });
    expect(mockSignOutSupabaseSession).not.toHaveBeenCalled();
  });

  it("signs out locally on 204, auto-relogins with new password, sets session, hydrates control state, and routes to /dashboard", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: "fake-fresh-jwt",
            refresh_token: "fake-fresh-refresh",
            expires_in: 3600,
            token_type: "bearer",
            must_change_password: false,
            user: {
              id: "u-1",
              email: "alice@example.edu",
              full_name: "Alice Doe",
              role: "viewer",
              is_admin: false,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    render(
      <ChangePasswordView
        accessToken="fake-temp-jwt"
        email="alice@example.edu"
        tempPassword="Fake-Temp-Pass-0000"
      />,
    );

    fireEvent.change(screen.getByLabelText("New Password"), {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/home");
    });

    expect(mockSignOutSupabaseSession).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/auth/change-password",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
      }),
    );
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      "http://localhost:8080/api/v1/auth/login",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
      }),
    );
    expect(mockSetSession).toHaveBeenCalledWith({
      access_token: "fake-fresh-jwt",
      refresh_token: "fake-fresh-refresh",
    });
    expect(mockHydrateControlStateFromApi).toHaveBeenCalledWith(
      "fake-fresh-jwt",
    );
  });

  it("falls back to sign-in view with 'Password updated, please sign in' when auto-relogin fails", async () => {
    const onFallbackToSignIn = vi.fn();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "human_verification_failed",
            message: "turnstile token required",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      );

    render(
      <ChangePasswordView
        accessToken="fake-temp-jwt"
        email="alice@example.edu"
        onFallbackToSignIn={onFallbackToSignIn}
      />,
    );

    fireEvent.change(screen.getByLabelText("New Password"), {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => {
      expect(onFallbackToSignIn).toHaveBeenCalledWith(
        "Password updated, please sign in",
      );
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("signs out when clicking Sign out in the header", async () => {
    const onSignedOut = vi.fn();
    render(
      <ChangePasswordView
        accessToken="fake-temp-jwt"
        email="alice@example.edu"
        onSignedOut={onSignedOut}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(mockSignOutSupabaseSession).toHaveBeenCalledTimes(1);
      expect(onSignedOut).toHaveBeenCalledTimes(1);
    });
  });

  it("is a popup that keeps focus inside and cannot be dismissed", () => {
    render(
      <>
        <button type="button">Outside</button>
        <ChangePasswordView accessToken="jwt" email="alice@example.edu" />
      </>,
    );
    const dialog = screen.getByRole("dialog", { name: "Set your new password" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByLabelText("New Password")).toHaveFocus();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /close|cancel/i })).toBeNull();

    const signOut = screen.getByRole("button", { name: "Sign out" });
    signOut.focus();
    fireEvent.keyDown(signOut, { key: "Tab" });
    expect(screen.getByLabelText("New Password")).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    expect(signOut).toHaveFocus();

    screen.getByRole("button", { name: "Outside" }).focus();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });
});
