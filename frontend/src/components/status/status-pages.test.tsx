import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AccessDeniedPage from "@/app/access-denied/page";
import AccountDisabledPage from "@/app/account-disabled/page";
import ErrorPage from "@/app/error";
import NotFound from "@/app/not-found";
import PasswordExpiredPage from "@/app/password-expired/page";
import SessionExpiredPage from "@/app/session-expired/page";
import SignInRequiredPage from "@/app/sign-in-required/page";
import { ConnectionProblem } from "@/components/status/Failures";

const open = (url: string) => window.history.replaceState(null, "", url);
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

describe("error pages", () => {
  afterEach(() => open("/"));

  it.each([
    [SignInRequiredPage, "Sign in required", /need to sign in/],
    [SessionExpiredPage, "Session expired", /session has ended/],
    [AccessDeniedPage, "Access Denied", /do not have permission/],
    [AccountDisabledPage, "Account disabled", /Contact your college admin/],
    [PasswordExpiredPage, "Temporary password expired", /new invitation/],
  ])("%o says what happened, what to do, and the logged reference", async (Page, title, text) => {
    open("/x?ref=AB12CD");
    render(<Page />);
    expect(heading()).toBe(title);
    expect(screen.getByRole("main")).toHaveTextContent(text);
    if (Page !== SignInRequiredPage) {
      expect(await screen.findByText("Reference: AB12CD")).toBeInTheDocument();
    }
  });

  it("never shows a reference that is not shaped like one", async () => {
    open("/account-disabled?ref=%3Cb%3Eyou%20are%20hacked");
    render(<AccountDisabledPage />);
    await Promise.resolve();
    expect(screen.queryByText(/Reference:/)).not.toBeInTheDocument();
  });

  it("brings the person back after signing in, to this site only", async () => {
    open("/session-expired?next=%2Fhome");
    const { unmount } = render(<SessionExpiredPage />);
    await vi.waitFor(() =>
      expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/login?next=%2Fhome"),
    );
    unmount();
    open("/sign-in-required?next=%2F%2Fevil.example");
    render(<SignInRequiredPage />);
    await Promise.resolve();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("has a page for an unknown address", () => {
    render(<NotFound />);
    expect(heading()).toBe("Page not found");
    expect(screen.getByRole("link", { name: "Go to my home" })).toHaveAttribute("href", "/home");
  });

  it("shows a reference and no details when something goes wrong", () => {
    const retry = vi.fn();
    const error = Object.assign(new Error("SELECT secret FROM users failed"), { digest: "778899" });
    render(<ErrorPage error={error} retry={retry} />);
    expect(heading()).toBe("Something went wrong");
    expect(screen.getByText("Reference: 778899")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("SELECT");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("offers a retry when the server cannot be reached", () => {
    const retry = vi.fn();
    render(<ConnectionProblem onRetry={retry} />);
    expect(heading()).toBe("Connection problem");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
