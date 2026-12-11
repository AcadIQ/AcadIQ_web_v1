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
  it("renders the simplified single-flow Auth Portal with plain top bar and no placeholders or dev banners", () => {
    render(<HomePage />);

    expect(
      screen.getByRole("heading", { name: "AcadIQ Institutional Access" }),
    ).toBeInTheDocument();

    const emailInput = screen.getByLabelText("Email");
    const passwordInput = screen.getByLabelText("Password");
    expect(emailInput).toBeInTheDocument();
    expect(emailInput).toHaveAttribute("type", "email");
    expect(passwordInput).toBeInTheDocument();
    expect(emailInput).not.toHaveAttribute("placeholder");
    expect(passwordInput).not.toHaveAttribute("placeholder");
    expect(
      screen.queryByLabelText(/Username/i),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Forgot Password" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Sign In" }),
    ).toBeInTheDocument();

    // Ensure top bar has no brand text or badge and offline notice box is removed
    expect(screen.queryByText(/Institutional Intelligence/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Directory sign-in is offline in this environment/i),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Open Institutional Overview/i }),
    ).not.toBeInTheDocument();

    // Ensure no social/OAuth or magic-link login buttons exist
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
