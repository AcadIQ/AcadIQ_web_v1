import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";

const mockPush = vi.fn();
const mockRefresh = vi.fn();

const mockSignInWithPassword = vi.fn();
const mockClientSignOut = vi.fn();
const mockGetSupabaseClient = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: mockPush,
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

vi.mock("@/lib/supabase/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/supabase/client")>(
    "@/lib/supabase/client",
  );
  return {
    ...actual,
    getSupabaseClient: () => mockGetSupabaseClient(),
    useSupabaseAuthStatus: () => ({
      configured: false,
      loading: false,
      user: null,
      email: null,
      signOut: mockClientSignOut,
    }),
  };
});

describe("LoginPage (/login)", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
    mockSignInWithPassword.mockReset();
    mockClientSignOut.mockReset();
    mockGetSupabaseClient.mockReturnValue(null);
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("shows Institution Slug only when entering a username without @", () => {
    render(<LoginPage />);

    expect(
      screen.queryByLabelText(/Institution Slug/i),
    ).not.toBeInTheDocument();

    const identifierInput = screen.getByLabelText("Email or Username");
    fireEvent.change(identifierInput, { target: { value: "iqac_owner" } });
    expect(screen.getByLabelText(/Institution Slug/i)).toBeInTheDocument();

    fireEvent.change(identifierInput, {
      target: { value: "iqac.owner@university.edu" },
    });
    expect(
      screen.queryByLabelText(/Institution Slug/i),
    ).not.toBeInTheDocument();
  });

  it("resolves username, verifies admin role via /api/v1/auth/me, and routes automatically to /dashboard/admin", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    mockGetSupabaseClient.mockReturnValue({
      auth: {
        signInWithPassword: mockSignInWithPassword,
        signOut: mockClientSignOut,
      },
    });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { session: { access_token: "jwt-admin" } },
      error: null,
    });

    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ email: "apex@university.edu" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user_id: "u-admin",
            tenant_id: "t-1",
            tenant_name: "Christ University",
            role: "admin",
            active: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "apex_admin" },
    });
    fireEvent.change(screen.getByLabelText(/Institution Slug/i), {
      target: { value: "christ-university" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "AdminPass123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard/admin");
    });
  });

  it("routes verified normal user accounts to /dashboard", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    mockGetSupabaseClient.mockReturnValue({
      auth: {
        signInWithPassword: mockSignInWithPassword,
        signOut: mockClientSignOut,
      },
    });
    mockSignInWithPassword.mockResolvedValueOnce({
      data: { session: { access_token: "jwt-owner" } },
      error: null,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          user_id: "u-owner",
          tenant_id: "t-1",
          tenant_name: "Christ University",
          role: "owner",
          active: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText("Email or Username"), {
      target: { value: "owner@university.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "OwnerPass123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith("/dashboard");
    });
  });
});
