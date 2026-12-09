import type { ReactNode } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SidebarNav } from "@/components/dashboard/SidebarNav";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";

const mockUsePathname = vi.fn(() => "/dashboard");

vi.mock("next/navigation", () => ({
  usePathname: () => mockUsePathname(),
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
});
