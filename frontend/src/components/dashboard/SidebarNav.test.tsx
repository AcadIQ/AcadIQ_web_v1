import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SidebarNav } from "@/components/dashboard/SidebarNav";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";
import * as supabaseClient from "@/lib/supabase/client";

const mockUsePathname = vi.fn(() => "/dashboard");
const mockPush = vi.fn();
const mockRefresh = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => mockUsePathname(),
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

describe("SidebarNav", () => {
  beforeEach(() => {
    mockPush.mockReset();
    mockRefresh.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
  it("renders all 15 platform modules in the navigation list", () => {
    render(<SidebarNav activeModuleId={1} />);

    const nav = screen.getByRole("navigation", { name: "Platform modules" });
    const links = within(nav).getAllByRole("link");
    expect(links).toHaveLength(15);

    for (const mod of PLATFORMS_MODULES) {
      const link = within(nav).getByRole("link", {
        name: new RegExp(`${mod.code}\\s*${mod.navLabel}`),
      });
      expect(link).toHaveAttribute("href", mod.href);
    }
  });

  it("highlights module 01 Institutional Overview with aria-current='page'", () => {
    render(<SidebarNav activeModuleId={1} />);

    const nav = screen.getByRole("navigation", { name: "Platform modules" });
    const moduleOneLink = within(nav).getByRole("link", {
      name: /01\s*Institutional Overview/,
    });
    expect(moduleOneLink).toHaveAttribute("aria-current", "page");
    expect(moduleOneLink).toHaveAttribute("href", "/dashboard");

    const otherLinks = within(nav)
      .getAllByRole("link")
      .filter((link) => link !== moduleOneLink);

    for (const link of otherLinks) {
      expect(link).not.toHaveAttribute("aria-current", "page");
    }
  });

  it("renders mobile drawer when mobileOpen is true and invokes onCloseMobile on close button or Escape", () => {
    const onCloseMobile = vi.fn();
    render(
      <SidebarNav
        activeModuleId={1}
        mobileOpen
        onCloseMobile={onCloseMobile}
      />,
    );

    const dialog = screen.getByRole("dialog", {
      name: "Mobile module navigation",
    });
    expect(dialog).toBeInTheDocument();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Close navigation menu" }),
    );
    expect(onCloseMobile).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCloseMobile).toHaveBeenCalledTimes(2);
  });

  it("links brand logo to /dashboard and returns to / on sign-out", async () => {
    const mockSignOut = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(supabaseClient, "useSupabaseAuthStatus").mockReturnValue({
      configured: true,
      loading: false,
      user: { id: "u-1", email: "user@university.edu" } as never,
      email: "user@university.edu",
      signOut: mockSignOut,
    });

    render(<SidebarNav activeModuleId={1} />);

    const brandLink = screen.getByRole("link", {
      name: /AcadIQ\s*Institutional Intelligence/i,
    });
    expect(brandLink).toHaveAttribute("href", "/dashboard");

    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith("/");
    });
  });
});
