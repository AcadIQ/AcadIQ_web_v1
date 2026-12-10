import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";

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

describe("LoginPage", () => {
  it("renders sign-in form, unconfigured Supabase banner, and dashboard preview link", () => {
    render(<LoginPage />);

    expect(
      screen.getByRole("heading", { name: "Institutional Sign In" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Supabase Auth Environment Not Configured"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Institutional Email")).toBeDisabled();
    expect(screen.getByLabelText("Password")).toBeDisabled();
    expect(
      screen.getByRole("link", { name: /Preview \/dashboard/i }),
    ).toHaveAttribute("href", "/dashboard");
  });
});
