import type { ReactNode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";

const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRefresh = vi.fn();
const mockSetSession = vi.fn();
const mockClientSignOut = vi.fn();
const mockGetSupabaseClient = vi.fn();
const mockGetSupabaseAccessToken = vi.fn();
const mockHydrateControlStateFromApi = vi.fn();

let mockAuthStatusState = {
  configured: false,
  loading: false,
  user: null as { id: string; email?: string } | null,
  email: null as string | null,
  signOut: mockClientSignOut,
};

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    refresh: mockRefresh,
  }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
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
    getSupabaseClient: () => mockGetSupabaseClient(),
    getSupabaseAccessToken: () => mockGetSupabaseAccessToken(),
    signOutSupabaseSession: async () => {
      await mockClientSignOut();
    },
    useSupabaseAuthStatus: () => mockAuthStatusState,
  };
});

describe("LoginPage (/login)", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    mockPush.mockReset();
    mockReplace.mockReset();
    mockRefresh.mockReset();
    mockSetSession.mockReset();
    mockSetSession.mockResolvedValue({ data: { session: null }, error: null });
    mockClientSignOut.mockReset();
    mockClientSignOut.mockResolvedValue({ error: null });
    mockGetSupabaseAccessToken.mockReset();
    mockGetSupabaseAccessToken.mockResolvedValue(null);
    mockHydrateControlStateFromApi.mockReset();
    mockHydrateControlStateFromApi.mockResolvedValue(undefined);
    mockGetSupabaseClient.mockReturnValue({
      auth: {
        setSession: mockSetSession,
        signOut: mockClientSignOut,
      },
    });
    mockAuthStatusState = {
      configured: false,
      loading: false,
      user: null,
      email: null,
      signOut: mockClientSignOut,
    };
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("renders a single Sign in to AcadIQ card with no Sign Up tab, account-type toggle, admin code, or offline preview link", () => {
    render(<LoginPage />);

    expect(
      screen.getByRole("heading", { name: "Sign in to AcadIQ" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Access is by invitation. Your administrator will email you a temporary password.",
      ),
    ).toBeInTheDocument();

    expect(screen.getByLabelText("Email or Username")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Show password" }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("turnstile-dev-badge")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign In" }),
    ).toBeInTheDocument();

    expect(screen.queryByRole("tab", { name: "Sign Up" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Normal User" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Apex Admin" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText(/Admin Authorization Code/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Open Overview Preview/i }),
    ).not.toBeInTheDocument();
  });

  it("toggles password visibility via the eye button", () => {
    render(<LoginPage />);

    const passwordInput = screen.getByLabelText("Password") as HTMLInputElement;
    expect(passwordInput.type).toBe("password");

    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(passwordInput.type).toBe("text");

    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(passwordInput.type).toBe("password");
  });

  it("renders invalid_credentials error state", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "invalid_credentials",
          message: "invalid credentials",
        }),
        { status: 401, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "alice@example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Fake-Wrong-Pass-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Email or password is incorrect",
      );
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("renders too_many_attempts live 1-second countdown and disables submit until 0", async () => {
    vi.useFakeTimers();

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "too_many_attempts",
          message: "too many failed login attempts",
          retry_after_seconds: 3,
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "alice@example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Fake-Wrong-Pass-0000" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Try again in 3s.");
    const lockedBtn = screen.getByRole("button", { name: /Locked \(3s\)/i });
    expect(lockedBtn).toBeDisabled();

    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Try again in 2s.");

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });

    const unlockedBtn = screen.getByRole("button", { name: "Sign In" });
    expect(unlockedBtn).not.toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders temp_password_expired, account_inactive, human_verification_failed, and network_error states", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: "temp_password_expired", message: "expired" }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: "account_inactive", message: "inactive" }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "human_verification_failed",
            message: "turnstile failed",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } },
        ),
      )
      .mockRejectedValueOnce(new Error("Connection refused"));

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "alice@example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Fake-Temp-Pass-0000" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your temporary password has expired. Ask your administrator to resend the invite.",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Your access is disabled. Contact your administrator.",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Human verification failed. Please complete the verification check and try again.",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Connection refused");
    });
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it("sets Supabase session, hydrates control state, and routes to /dashboard when must_change_password is false", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "fake-access-token",
          refresh_token: "fake-refresh-token",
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

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "alice@example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Fake-Strong-Pass-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(mockSetSession).toHaveBeenCalledWith({
        access_token: "fake-access-token",
        refresh_token: "fake-refresh-token",
      });
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      "http://localhost:8080/api/v1/auth/login",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
      }),
    );
    expect(mockHydrateControlStateFromApi).toHaveBeenCalledWith(
      "fake-access-token",
    );
    expect(mockPush).toHaveBeenCalledWith("/home");
  });

  it("renders ChangePasswordView when login returns must_change_password: true", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          access_token: "fake-temp-access",
          refresh_token: "fake-temp-refresh",
          expires_in: 3600,
          token_type: "bearer",
          must_change_password: true,
          user: {
            id: "u-2",
            email: "bob@example.edu",
            full_name: "Bob Smith",
            role: "reviewer",
            is_admin: false,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "bob@example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Fake-Temp-Pass-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Set your new password" }),
      ).toBeInTheDocument();
    });

    expect(mockSetSession).toHaveBeenCalledWith({
      access_token: "fake-temp-access",
      refresh_token: "fake-temp-refresh",
    });
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Sign In Form").closest("[inert]"),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("shows active session summary with Continue to Dashboard when already signed in", async () => {
    mockAuthStatusState = {
      configured: true,
      loading: false,
      user: { id: "u-active", email: "active@example.edu" },
      email: "active@example.edu",
      signOut: mockClientSignOut,
    };
    mockGetSupabaseAccessToken.mockResolvedValueOnce("fake-active-jwt");

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user_id: "u-active",
          institution_name: "Christ University",
          full_name: "Active User",
          email: "active@example.edu",
          role: "admin",
          is_admin: true,
          active: true,
          must_change_password: false,
          permissions: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<LoginPage />);

    expect(
      screen.getByText("Active Institutional Session"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Continue to Dashboard/i }),
    ).toHaveAttribute("href", "/dashboard");

    await waitFor(() => {
      expect(screen.getByText("Christ University")).toBeInTheDocument();
    });
  });

  it("links to forgot password, not to one-time links", () => {
    render(<LoginPage />);
    expect(
      screen.getByRole("link", { name: "Forgot password?" }),
    ).toHaveAttribute("href", "/auth/forgot-password");
    expect(screen.queryByRole("link", { name: /one-time/i })).toBeNull();
  });

  it("signs in again after the new password and returns to the page asked for", async () => {
    window.history.replaceState(null, "", "/login?next=%2Fprofile");
    const loginReply = (mustChange: boolean, token: string) =>
      new Response(
        JSON.stringify({
          access_token: token,
          refresh_token: `${token}-refresh`,
          expires_in: 3600,
          token_type: "bearer",
          must_change_password: mustChange,
          user: {
            id: "u-2",
            email: "bob@example.edu",
            full_name: "Bob",
            role: "owner",
            is_admin: false,
          },
        }),
        { status: 200 },
      );
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(loginReply(true, "temp"))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(loginReply(false, "fresh"));

    render(<LoginPage />);
    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "bob@example.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "Fake-Temp-Pass-0000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    fireEvent.change(await screen.findByLabelText("New Password"), {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "Fake-Strong-Passphrase-9999!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith("/profile"));
    expect(JSON.parse(String(fetchSpy.mock.calls[2][1]?.body))).toMatchObject({
      password: "Fake-Strong-Passphrase-9999!",
    });
    expect(mockSetSession).toHaveBeenLastCalledWith({
      access_token: "fresh",
      refresh_token: "fresh-refresh",
    });
    window.history.replaceState(null, "", "/");
  });
});
