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
  it("renders the single Sign in to AcadIQ card without public Sign Up or dev Turnstile banner", () => {
    render(<HomePage />);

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
      screen.getByRole("button", { name: "Sign In" }),
    ).toBeInTheDocument();

    // Ensure Sign Up tab, mode toggles, offline preview bypass, and social logins do not exist
    expect(screen.queryByRole("tab", { name: "Sign Up" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Normal User" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apex Admin" })).not.toBeInTheDocument();
    expect(screen.queryByText(/Open Overview Preview/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Google/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/GitHub/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Magic Link/i)).not.toBeInTheDocument();

    // Confirm removal of legacy tabs, access mode controls, and dev badges/banners
    expect(
      screen.queryByRole("tab", { name: "Sign Up" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Credentials Only/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Access Mode/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Normal User" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Apex Admin" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("turnstile-dev-badge")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Supabase Auth Environment Not Configured"),
    ).not.toBeInTheDocument();
  });
});
