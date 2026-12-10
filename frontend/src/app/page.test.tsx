import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import HomePage from "@/app/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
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

describe("HomePage (/)", () => {
  it("renders the Brand-Palette Auth Portal with Sign In / Sign Up tabs, Turnstile dev badge, and offline preview link", () => {
    render(<HomePage />);

    expect(
      screen.getByRole("heading", { name: "AcadIQ Institutional Access" }),
    ).toBeInTheDocument();

    expect(screen.getByRole("tab", { name: "Sign In" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Sign Up" })).toHaveAttribute(
      "aria-selected",
      "false",
    );

    expect(screen.getByLabelText("Email or Username")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Normal User" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Apex Admin" }),
    ).toBeInTheDocument();

    expect(screen.getByTestId("turnstile-dev-badge")).toHaveTextContent(
      "Cloudflare Turnstile ready — configure NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    );

    expect(
      screen.getByText("Supabase Auth Environment Not Configured"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("For offline UI testing only"),
    ).toBeInTheDocument();

    const previewLinks = screen.getAllByRole("link", {
      name: /Open Overview Preview/i,
    });
    expect(previewLinks.length).toBeGreaterThanOrEqual(1);
    expect(previewLinks[0]).toHaveAttribute("href", "/dashboard");

    // Ensure no social/OAuth or magic-link login buttons exist
    expect(screen.queryByText(/Google/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/GitHub/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Magic Link/i)).not.toBeInTheDocument();
  });
});
