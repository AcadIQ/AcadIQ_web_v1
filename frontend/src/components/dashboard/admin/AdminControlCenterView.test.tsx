import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { AdminControlCenterView } from "@/components/dashboard/admin/AdminControlCenterView";
import {
  clearStoredControlState,
  resetControlCache,
} from "@/lib/admin/controlStore";
import * as supabaseClient from "@/lib/supabase/client";
import * as authApi from "@/lib/api/auth";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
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

describe("AdminControlCenterView", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    window.localStorage.clear();
    clearStoredControlState(false);
    resetControlCache();
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
  });

  afterEach(() => {
    cleanup();
    clearStoredControlState(false);
    resetControlCache();
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("shows only the people screen, toggles user module permissions, and toggles preview mode", () => {
    render(<AdminControlCenterView />);

    expect(
      screen.queryByRole("tablist", { name: "Admin control sections" }),
    ).not.toBeInTheDocument();
    const panel = document.body;
    expect(
      within(panel).getByText("Local Access Directory & Module Permissions"),
    ).toBeInTheDocument();

    const raoRow = within(panel)
      .getByText("Prof. Vikramaditya Rao")
      .closest("tr")!;
    const modulesBtn = within(raoRow).getByRole("button", {
      name: /\/ 15 modules/,
    });
    const initialModulesLabel = modulesBtn.textContent ?? "";
    fireEvent.click(modulesBtn);

    expect(
      within(panel).getByText(
        /Module Access \(01–15\) — Prof\. Vikramaditya Rao/,
      ),
    ).toBeInTheDocument();

    fireEvent.click(
      within(panel).getByRole("button", { name: /^02\s*Accreditation & Quality$/ }),
    );
    expect(
      within(raoRow).getByRole("button", { name: /\/ 15 modules/ }).textContent,
    ).not.toBe(initialModulesLabel);

    fireEvent.click(
      within(raoRow).getByRole("button", { name: "Preview as User" }),
    );
    expect(
      within(panel).getByText("Live User Preview Active"),
    ).toBeInTheDocument();

    const stopButtons = within(panel).getAllByRole("button", {
      name: "Stop Preview",
    });
    fireEvent.click(stopButtons[0]);
    expect(
      within(panel).queryByText("Live User Preview Active"),
    ).not.toBeInTheDocument();
  });

  it("blocks editing and renders 403 Apex Admin Access Required card for authenticated non-admin users", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    vi.spyOn(supabaseClient, "useSupabaseAuthStatus").mockReturnValue({
      configured: true,
      loading: false,
      user: { id: "user-owner-1", email: "owner@university.edu" } as never,
      email: "owner@university.edu",
      signOut: vi.fn(),
    });
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-owner",
    );
    const mockAuthMeData = {
      user_id: "user-owner-1",
      institution_name: "Christ University",
      full_name: "Domain Owner",
      email: "owner@university.edu",
      role: "owner" as const,
      is_admin: false,
      active: true,
      must_change_password: false,
      temp_password_expires_at: null,
      permissions: [] as { action: string; resource: string }[],
    };
    vi.spyOn(authApi, "fetchAuthMe").mockResolvedValue({
      ok: true,
      status: 200,
      data: mockAuthMeData,
    });

    render(<AdminControlCenterView />);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "403 Apex Admin Access Required" }),
      ).toBeInTheDocument();
    });

    expect(
      screen.queryByText("Local Access Directory & Module Permissions"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Back to Institutional Overview/i }),
    ).toHaveAttribute("href", "/dashboard");
  });
});
