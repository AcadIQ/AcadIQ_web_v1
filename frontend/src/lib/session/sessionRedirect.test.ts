import { afterEach, describe, expect, it } from "vitest";
import {
  buildLoginPath,
  getSafeNextPath,
  resolvePostLoginPath,
} from "@/lib/session/sessionRedirect";

describe("session redirects", () => {
  afterEach(() => window.history.replaceState(null, "", "/"));

  it("only accepts paths on this site as a return address", () => {
    expect(getSafeNextPath("/home?tab=1")).toBe("/home?tab=1");
    for (const bad of [
      null,
      "",
      "/",
      "home",
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/a/..//evil.example",
      "/login",
      "/login?next=/home",
      "/auth/reset-password",
      "/access-denied?reason=admin_required",
    ]) {
      expect(getSafeNextPath(bad)).toBeNull();
    }
  });

  it("remembers the current page on the way to sign-in", () => {
    window.history.replaceState(null, "", "/home?x=1");
    expect(buildLoginPath("session_ended")).toBe(
      "/login?reason=session_ended&next=%2Fhome%3Fx%3D1",
    );
    window.history.replaceState(null, "", "/login?next=%2Fprofile");
    expect(buildLoginPath()).toBe("/login?next=%2Fprofile");
  });

  it("sends each role to a page it may open", () => {
    expect(resolvePostLoginPath("admin", null)).toBe("/dashboard/admin");
    expect(resolvePostLoginPath("owner", null)).toBe("/home");
    expect(resolvePostLoginPath("owner", "/profile")).toBe("/profile");
    expect(resolvePostLoginPath("owner", "/dashboard/admin/ownership")).toBe(
      "/home",
    );
    expect(resolvePostLoginPath("admin", "/dashboard/admin/ownership")).toBe(
      "/dashboard/admin/ownership",
    );
  });
});
