import { StrictMode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ForgotPasswordPage from "@/app/auth/forgot-password/page";
import ResetPasswordPage from "@/app/auth/reset-password/page";
import * as module1 from "@/lib/api/module1";

const mockReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mockReplace, refresh: vi.fn() }),
}));

describe("ForgotPasswordPage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("shows the same message for every accepted address, and errors as errors", async () => {
    const request = vi
      .spyOn(module1, "requestPasswordReset")
      .mockResolvedValueOnce({ ok: true, status: 202 })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        error: "Too many tries. Wait a minute.",
      });
    render(<ForgotPasswordPage />);
    fireEvent.change(screen.getByLabelText(/Institutional Email/), {
      target: { value: "a@example.edu" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "If an active account matches that email, a password reset link has been sent.",
    );
    expect(request).toHaveBeenCalledWith("a@example.edu", null);

    fireEvent.click(
      await screen.findByRole("button", { name: "Send reset link" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many tries");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("ResetPasswordPage", () => {
  const renderAt = (url: string) => {
    window.history.replaceState(null, "", url);
    render(
      <StrictMode>
        <ResetPasswordPage />
      </StrictMode>,
    );
  };
  const openLink = async () => {
    renderAt("/auth/reset-password#token=secret-token");
    await waitFor(() => expect(window.location.hash).toBe(""));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Save new password" }),
      ).toBeEnabled(),
    );
  };
  const fillAndSubmit = () => {
    for (const label of [/^New Password/, /^Confirm New Password/]) {
      fireEvent.change(screen.getByLabelText(label), {
        target: { value: "a-long-new-password" },
      });
    }
    fireEvent.click(screen.getByRole("button", { name: "Save new password" }));
  };

  beforeEach(() => {
    mockReplace.mockReset();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("takes the token out of the address, stores it nowhere, and lets a weak password be fixed", async () => {
    const reset = vi
      .spyOn(module1, "resetPasswordWithToken")
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        errorCode: "weak_password",
        error: "Choose a stronger password.",
        reasons: ["max_length_72"],
      })
      .mockResolvedValueOnce({ ok: true, status: 204 });
    await openLink();
    expect(document.body.innerHTML).not.toContain("secret-token");
    expect(window.sessionStorage.length + window.localStorage.length).toBe(0);

    fillAndSubmit();
    expect(await screen.findByText(/Use 72 characters or fewer/)).toBeVisible();
    fillAndSubmit();
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/login?notice=password_updated"),
    );
    expect(reset).toHaveBeenLastCalledWith(
      "secret-token",
      "a-long-new-password",
    );
  });

  it("offers a new link when the token is refused", async () => {
    vi.spyOn(module1, "resetPasswordWithToken").mockResolvedValue({
      ok: false,
      status: 400,
      errorCode: "invalid_reset_token",
    });
    await openLink();
    fillAndSubmit();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This reset link is not valid or has expired.",
    );
    expect(
      screen.getByRole("link", { name: "Ask for a new link" }),
    ).toHaveAttribute("href", "/auth/forgot-password");
  });

  it("does not accept a token from the query string", async () => {
    renderAt("/auth/reset-password?token=secret-token");
    expect(await screen.findByRole("alert")).toHaveTextContent("not valid");
  });
});
