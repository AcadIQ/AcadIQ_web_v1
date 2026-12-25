import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { UsersTab } from "@/components/dashboard/admin/UsersTab";
import {
  clearStoredControlState,
  resetControlCache,
} from "@/lib/admin/controlStore";
import * as usersApi from "@/lib/api/users";
import * as supabaseClient from "@/lib/supabase/client";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

function makeUser(
  overrides: Partial<usersApi.AdminUserRecord> = {},
): usersApi.AdminUserRecord {
  return {
    id: "user-1",
    full_name: "Dr. Priya Nair",
    username: "priya.nair",
    email: "priya@university.edu",
    role: "admin",
    is_admin: true,
    active: true,
    must_change_password: false,
    temp_password_expires_at: null,
    invite_status: "accepted",
    invite_seq: 1,
    last_login_at: "2026-12-10T09:00:00Z",
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-10T09:00:00Z",
    ...overrides,
  };
}

describe("UsersTab", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
    vi.spyOn(supabaseClient, "getSupabaseAccessToken").mockResolvedValue(
      "jwt-admin",
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("renders users table with badges, pagination, and no password fields", async () => {
    const adminUser = makeUser();
    const invitedViewer = makeUser({
      id: "user-2",
      full_name: "Ravi Kumar",
      username: "ravi.k",
      email: "ravi@university.edu",
      role: "viewer",
      is_admin: false,
      active: true,
      must_change_password: true,
      invite_status: "sent",
      last_login_at: null,
    });
    const pageTwoUser = makeUser({
      id: "user-3",
      full_name: "Meera Shah",
      username: null,
      email: "meera@university.edu",
      role: "reviewer",
      is_admin: false,
      active: false,
      must_change_password: false,
      invite_status: "accepted",
    });

    const listSpy = vi
      .spyOn(usersApi, "listAdminUsers")
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          items: [adminUser, invitedViewer],
          next_cursor: "cursor-page-2",
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: {
          items: [pageTwoUser],
        },
      });

    const { container } = render(<UsersTab currentUserId="user-1" />);

    await waitFor(() => {
      expect(screen.getByText("Dr. Priya Nair")).toBeInTheDocument();
    });

    expect(screen.getByText("Ravi Kumar")).toBeInTheDocument();
    expect(
      within(screen.getByText("Dr. Priya Nair").closest("tr")!).getByText(
        "Admin",
        { selector: "span" },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Accepted")).toBeInTheDocument();
    expect(screen.getByText("Sent")).toBeInTheDocument();
    expect(screen.getByText("Never")).toBeInTheDocument();
    expect(container.querySelector('input[type="password"]')).toBeNull();

    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await waitFor(() => {
      expect(screen.getByText("Meera Shah")).toBeInTheDocument();
    });

    expect(listSpy).toHaveBeenNthCalledWith(1, "jwt-admin", 10);
    expect(listSpy).toHaveBeenNthCalledWith(2, "jwt-admin", 10, "cursor-page-2");
    expect(screen.queryByText("Dr. Priya Nair")).not.toBeInTheDocument();
    expect(screen.getByText("Page 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Previous" })).toBeEnabled();
  });

  it("deletes a user only after confirming, and shows why a delete is refused", async () => {
    const other = makeUser({
      id: "user-2",
      full_name: "Ravi Kumar",
      email: "ravi@university.edu",
      role: "owner",
      is_admin: false,
    });
    vi.spyOn(usersApi, "listAdminUsers")
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [makeUser(), other] },
      })
      .mockResolvedValue({
        ok: true,
        status: 200,
        data: { items: [makeUser()] },
      });
    const deleteSpy = vi
      .spyOn(usersApi, "deleteAdminUser")
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        errorCode: "user_has_history",
        error: "This person owns items or entered values.",
      })
      .mockResolvedValueOnce({ ok: true, status: 204 });

    render(<UsersTab currentUserId="user-1" />);
    await screen.findByText("Ravi Kumar");

    expect(
      screen.getByRole("button", { name: "Delete Dr. Priya Nair" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Delete Ravi Kumar" }));
    expect(deleteSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    await screen.findByText(/owns items or entered values/);
    expect(screen.getByText("Ravi Kumar")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Delete Ravi Kumar" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete account" }));
    await screen.findByText("Ravi Kumar was deleted.");
    await waitFor(() => {
      expect(screen.queryByText("Ravi Kumar")).not.toBeInTheDocument();
    });
    expect(deleteSpy).toHaveBeenLastCalledWith("jwt-admin", "user-2");
  });

  it("validates invite form, syncs Make admin checkbox, and updates table only after 201 success", async () => {
    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [makeUser()] },
    });

    let resolveCreate:
      | ((value: usersApi.UsersApiResult<usersApi.CreateAdminUserResponse>) => void)
      | null = null;
    const createSpy = vi
      .spyOn(usersApi, "createAdminUser")
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveCreate = resolve;
          }),
      );

    render(<UsersTab currentUserId="user-1" />);

    await waitFor(() => {
      expect(screen.getByText("Dr. Priya Nair")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Invite user" }));
    const dialog = screen.getByRole("dialog", { name: "Invite User" });
    expect(dialog).toHaveAttribute("aria-modal", "true");

    // Trigger client-side validation errors
    fireEvent.change(within(dialog).getByLabelText("Full Name"), {
      target: { value: "A" },
    });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "not-an-email" },
    });
    fireEvent.change(within(dialog).getByLabelText("Username (optional)"), {
      target: { value: "Bad Name!" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));

    expect(
      within(dialog).getByText("Full name must be between 2 and 120 characters."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Enter a valid email address."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Username must be 3–32 characters/),
    ).toBeInTheDocument();
    expect(createSpy).not.toHaveBeenCalled();

    // Verify Make admin checkbox <-> Role select synchronization
    const roleSelect = within(dialog).getByLabelText("Role") as HTMLSelectElement;
    const makeAdminCheckbox = within(dialog).getByLabelText(
      "Make admin",
    ) as HTMLInputElement;

    fireEvent.click(makeAdminCheckbox);
    expect(makeAdminCheckbox.checked).toBe(true);
    expect(roleSelect.value).toBe("admin");
    expect(roleSelect).toBeDisabled();

    fireEvent.click(makeAdminCheckbox);
    expect(makeAdminCheckbox.checked).toBe(false);
    expect(roleSelect).not.toBeDisabled();
    expect(roleSelect.value).toBe("owner");

    fireEvent.change(roleSelect, { target: { value: "admin" } });
    expect(makeAdminCheckbox.checked).toBe(true);
    expect(roleSelect).toBeDisabled();

    // Only Admin and Owner can be given to someone
    expect(
      within(roleSelect).getAllByRole("option").map((o) => o.textContent),
    ).toEqual(["Admin", "Owner"]);

    // Uncheck Make admin to go back to Owner for submission
    fireEvent.click(makeAdminCheckbox);
    fireEvent.change(within(dialog).getByLabelText("Full Name"), {
      target: { value: "Alice Doe" },
    });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "alice@example.edu" },
    });
    fireEvent.change(within(dialog).getByLabelText("Username (optional)"), {
      target: { value: "alice.doe" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith("jwt-admin", {
        full_name: "Alice Doe",
        email: "alice@example.edu",
        username: "alice.doe",
        role: "owner",
        is_admin: false,
      });
    });

    // Must not appear before server 2xx resolves
    expect(screen.queryByText("Alice Doe")).not.toBeInTheDocument();

    const createdUser = makeUser({
      id: "user-alice",
      full_name: "Alice Doe",
      email: "alice@example.edu",
      username: "alice.doe",
      role: "owner",
      is_admin: false,
      must_change_password: true,
      invite_status: "sent",
    });

    resolveCreate!({
      ok: true,
      status: 201,
      data: {
        user: createdUser,
        invite: {
          status: "sent",
          expires_at: "2026-12-12T14:00:00Z",
        },
      },
    });

    await waitFor(() => {
      expect(screen.getByText("Alice Doe")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Invitation sent to alice@example.edu"),
    ).toBeInTheDocument();
  });

  it("shows warning banner with Resend invite button when email_delivery_failed warning is returned", async () => {
    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [makeUser()] },
    });

    const failedUser = makeUser({
      id: "user-failed",
      full_name: "Kiran Rao",
      email: "kiran@example.edu",
      username: "kiran.rao",
      role: "viewer",
      is_admin: false,
      must_change_password: true,
      invite_status: "failed",
    });

    vi.spyOn(usersApi, "createAdminUser").mockResolvedValue({
      ok: true,
      status: 201,
      data: {
        user: failedUser,
        invite: {
          status: "failed",
          expires_at: "2026-12-12T14:00:00Z",
        },
        warnings: ["email_delivery_failed"],
      },
    });

    const resendSpy = vi
      .spyOn(usersApi, "resendAdminUserInvite")
      .mockResolvedValue({
        ok: true,
        status: 200,
        data: {
          invite: {
            status: "sent",
            expires_at: "2026-12-12T15:00:00Z",
          },
        },
      });

    render(<UsersTab currentUserId="user-1" />);
    await waitFor(() => {
      expect(screen.getByText("Dr. Priya Nair")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Invite user" }));
    const dialog = screen.getByRole("dialog", { name: "Invite User" });
    fireEvent.change(within(dialog).getByLabelText("Full Name"), {
      target: { value: "Kiran Rao" },
    });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "kiran@example.edu" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));

    const alertBanner = await screen.findByRole("alert");
    expect(alertBanner).toHaveTextContent("email_delivery_failed");
    expect(screen.getByText(/^Account created for /)).toBeInTheDocument();
    expect(screen.queryByText(/^Invitation sent to /)).not.toBeInTheDocument();

    const retryButton = within(alertBanner).getByRole("button", {
      name: "Resend invite",
    });
    fireEvent.click(retryButton);

    await waitFor(() => {
      expect(resendSpy).toHaveBeenCalledWith("jwt-admin", "user-failed");
    });

    await waitFor(() => {
      expect(screen.queryByText(/email_delivery_failed/)).not.toBeInTheDocument();
    });
    const kiranRow = screen.getByText("Kiran Rao").closest("tr")!;
    expect(within(kiranRow).getByText("Sent")).toBeInTheDocument();
  });

  it("requires confirmation to deactivate, updates only after 2xx, and surfaces 409 last-admin conflict", async () => {
    const otherAdmin = makeUser({
      id: "user-admin-2",
      full_name: "Second Admin",
      email: "admin2@university.edu",
      username: "admin2",
      role: "admin",
      is_admin: true,
      active: true,
      invite_status: "accepted",
    });
    const viewerUser = makeUser({
      id: "user-viewer-2",
      full_name: "Viewer User",
      email: "viewer@university.edu",
      username: "viewer2",
      role: "viewer",
      is_admin: false,
      active: true,
      invite_status: "accepted",
    });

    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [otherAdmin, viewerUser] },
    });

    let resolveDeactivate:
      | ((value: usersApi.UsersApiResult<usersApi.AdminUserRecord>) => void)
      | null = null;
    const updateSpy = vi
      .spyOn(usersApi, "updateAdminUser")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDeactivate = resolve;
          }),
      )
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        errorCode: "conflict",
        error: "cannot deactivate the last active admin",
      });

    render(<UsersTab currentUserId="user-self" />);

    await waitFor(() => {
      expect(screen.getByText("Viewer User")).toBeInTheDocument();
    });

    const viewerRow = screen.getByText("Viewer User").closest("tr")!;
    fireEvent.click(within(viewerRow).getByRole("button", { name: "Deactivate" }));

    const confirmDialog = screen.getByRole("dialog", {
      name: "Deactivate Viewer User?",
    });
    fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Confirm Deactivate" }),
    );

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith("jwt-admin", "user-viewer-2", {
        active: false,
      });
    });

    // Still Active until 2xx returns
    expect(within(viewerRow).getByText("Active")).toBeInTheDocument();

    resolveDeactivate!({
      ok: true,
      status: 200,
      data: { ...viewerUser, active: false },
    });

    await waitFor(() => {
      expect(within(viewerRow).getByText("Inactive")).toBeInTheDocument();
    });

    // Now test 409 conflict on last active admin
    const adminRow = screen.getByText("Second Admin").closest("tr")!;
    fireEvent.click(within(adminRow).getByRole("button", { name: "Deactivate" }));
    const adminConfirm = screen.getByRole("dialog", {
      name: "Deactivate Second Admin?",
    });
    fireEvent.click(
      within(adminConfirm).getByRole("button", { name: "Confirm Deactivate" }),
    );

    const errorAlert = await screen.findByRole("alert");
    expect(errorAlert).toHaveTextContent(
      "cannot deactivate the last active admin",
    );
    expect(within(adminRow).getByText("Active")).toBeInTheDocument();
  });

  it("updates role only after 2xx and reverts/shows 409 error on last-admin role change conflict", async () => {
    const adminUser = makeUser({
      id: "user-admin-1",
      full_name: "Only Admin",
      email: "admin@university.edu",
      role: "admin",
      is_admin: true,
      active: true,
      invite_status: "accepted",
    });
    const viewerUser = makeUser({
      id: "user-viewer-1",
      full_name: "Normal Viewer",
      email: "viewer@university.edu",
      role: "viewer",
      is_admin: false,
      active: true,
      invite_status: "accepted",
    });

    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [adminUser, viewerUser] },
    });

    const updateSpy = vi
      .spyOn(usersApi, "updateAdminUser")
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { ...viewerUser, role: "owner" },
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        errorCode: "conflict",
        error: "cannot demote the last active admin",
      });

    render(<UsersTab currentUserId="user-self" />);

    await waitFor(() => {
      expect(screen.getByText("Normal Viewer")).toBeInTheDocument();
    });

    const viewerRoleSelect = screen.getByLabelText(
      "Role for Normal Viewer",
    ) as HTMLSelectElement;
    fireEvent.change(viewerRoleSelect, { target: { value: "owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm role change" }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        "jwt-admin",
        "user-viewer-1",
        expect.objectContaining({ role: "owner" }),
      );
      expect(viewerRoleSelect.value).toBe("owner");
    });

    const adminRoleSelect = screen.getByLabelText(
      "Role for Only Admin",
    ) as HTMLSelectElement;
    fireEvent.change(adminRoleSelect, { target: { value: "owner" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm role change" }));

    const errorAlert = await screen.findByRole("alert");
    expect(errorAlert).toHaveTextContent("cannot demote the last active admin");
    expect(adminRoleSelect.value).toBe("admin");
  });

  it("hides Resend invite action for accepted or inactive users and supports Escape closing dialogs", async () => {
    const acceptedUser = makeUser({
      id: "user-accepted",
      full_name: "Accepted User",
      email: "accepted@university.edu",
      invite_status: "accepted",
      must_change_password: false,
      active: true,
    });
    const inactiveUser = makeUser({
      id: "user-inactive",
      full_name: "Inactive User",
      email: "inactive@university.edu",
      invite_status: "sent",
      must_change_password: true,
      active: false,
    });
    const pendingUser = makeUser({
      id: "user-pending",
      full_name: "Pending User",
      email: "pending@university.edu",
      invite_status: "pending",
      must_change_password: true,
      active: true,
    });

    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [acceptedUser, inactiveUser, pendingUser] },
    });

    render(<UsersTab currentUserId="user-self" />);

    await waitFor(() => {
      expect(screen.getByText("Accepted User")).toBeInTheDocument();
    });

    const acceptedRow = screen.getByText("Accepted User").closest("tr")!;
    expect(
      within(acceptedRow).queryByRole("button", { name: "Resend invite" }),
    ).not.toBeInTheDocument();

    const inactiveRow = screen.getByText("Inactive User").closest("tr")!;
    expect(
      within(inactiveRow).queryByRole("button", { name: "Resend invite" }),
    ).not.toBeInTheDocument();

    const pendingRow = screen.getByText("Pending User").closest("tr")!;
    expect(
      within(pendingRow).getByRole("button", { name: "Resend invite" }),
    ).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Invite user" }));
    expect(
      screen.getByRole("dialog", { name: "Invite User" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Invite User" }),
    ).not.toBeInTheDocument();
  });

  it("sends filters to the server after a pause and ignores late replies", async () => {
    let resolveSlow!: (
      value: usersApi.UsersApiResult<usersApi.ListAdminUsersResponse>,
    ) => void;
    const listSpy = vi
      .spyOn(usersApi, "listAdminUsers")
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [makeUser()], next_cursor: "c-1" },
      })
      .mockImplementationOnce(
        () => new Promise((resolve) => (resolveSlow = resolve)),
      )
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: { items: [makeUser({ id: "u-new", full_name: "New Match" })] },
      });
    render(<UsersTab currentUserId="user-self" />);
    await screen.findByText("Dr. Priya Nair");

    const search = screen.getByLabelText("Search users");
    fireEvent.change(search, { target: { value: "o" } });
    fireEvent.change(search, { target: { value: "old" } });
    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2));
    expect(listSpy).toHaveBeenLastCalledWith("jwt-admin", 10, undefined, {
      query: "old",
    });

    fireEvent.change(search, { target: { value: "new" } });
    fireEvent.change(screen.getByLabelText("Filter by role"), {
      target: { value: "reviewer" },
    });
    fireEvent.change(screen.getByLabelText("Filter by status"), {
      target: { value: "disabled" },
    });
    await screen.findByText("New Match");
    expect(listSpy).toHaveBeenLastCalledWith("jwt-admin", 10, undefined, {
      query: "new",
      role: "reviewer",
      status: "disabled",
    });
    expect(listSpy).toHaveBeenCalledTimes(3);

    await act(async () => {
      resolveSlow({
        ok: true,
        status: 200,
        data: { items: [makeUser({ id: "u-old", full_name: "Old Match" })] },
      });
    });
    expect(screen.queryByText("Old Match")).toBeNull();
    expect(screen.getByText("New Match")).toBeInTheDocument();
  });

  it("changes several users at once after asking, and never the current user", async () => {
    const legacy = makeUser({
      id: "u-2",
      full_name: "Old Reviewer",
      role: "reviewer",
      is_admin: false,
    });
    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [makeUser(), legacy] },
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ updated: [{ ...legacy, role: "owner" }] }), {
        status: 200,
      }),
    );
    render(<UsersTab currentUserId="user-1" />);
    await screen.findByText("Old Reviewer");

    const roleSelect = screen.getByLabelText("Role for Old Reviewer");
    expect(roleSelect).toHaveDisplayValue("Reviewer");
    expect(
      within(roleSelect)
        .getAllByRole("option")
        .filter((o) => !(o as HTMLOptionElement).disabled)
        .map((o) => o.textContent),
    ).toEqual(["Admin", "Owner"]);

    expect(screen.getByLabelText("Select Dr. Priya Nair")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Select all visible users"));
    expect(screen.getByLabelText("Bulk role")).toHaveDisplayValue("Owner");
    fireEvent.click(screen.getByRole("button", { name: "Apply role" }));
    expect(fetchSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Apply change" }));

    expect(await screen.findByText("Updated 1 user(s).")).toBeInTheDocument();
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("http://localhost:8080/api/v1/admin/users/bulk");
    expect(JSON.parse(String(init?.body))).toEqual({
      user_ids: ["u-2"],
      role: "owner",
    });
  });

  it("has no link to the guests screen", async () => {
    vi.spyOn(usersApi, "listAdminUsers").mockResolvedValue({
      ok: true,
      status: 200,
      data: { items: [] },
    });
    render(<UsersTab />);
    await screen.findByText("No users provisioned yet.");
    expect(screen.queryByRole("link", { name: /guest/i })).toBeNull();
  });
});

describe("users API client", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "http://localhost:8080";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("calls admin users endpoints with no-store, Bearer auth, and parses 409 error envelope", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ items: [], next_cursor: "next-1" }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: "conflict",
            message: "cannot deactivate the last active admin",
          }),
          { status: 409 },
        ),
      );
    globalThis.fetch = fetchMock as typeof fetch;

    const listRes = await usersApi.listAdminUsers("tok-123", 25, "cur-0");
    expect(listRes.ok).toBe(true);
    expect(listRes.data?.next_cursor).toBe("next-1");
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      "http://localhost:8080/api/v1/admin/users?limit=25&cursor=cur-0",
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: "Bearer tok-123",
        },
        cache: "no-store",
      },
    );

    const patchRes = await usersApi.updateAdminUser("tok-123", "u-9", {
      active: false,
    });
    expect(patchRes.ok).toBe(false);
    expect(patchRes.status).toBe(409);
    expect(patchRes.errorCode).toBe("conflict");
    expect(patchRes.error).toBe("cannot deactivate the last active admin");
  });
});

describe("UsersTab local directory mode (!apiBaseUrl)", () => {
  const originalBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    clearStoredControlState(false);
    resetControlCache();
  });

  afterEach(() => {
    clearStoredControlState(false);
    resetControlCache();
    if (originalBaseUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    } else {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalBaseUrl;
    }
  });

  it("supports search, role filter, provisioning with presets, module toggles, preview mode, and policy matrix", () => {
    render(<UsersTab />);

    expect(
      screen.getByText("Local Access Directory & Module Permissions"),
    ).toBeInTheDocument();
    expect(screen.getByText("Dr. Ananya Deshmukh")).toBeInTheDocument();
    expect(screen.getByText("Prof. Vikramaditya Rao")).toBeInTheDocument();

    // Filter by role
    const filterGroup = screen.getByRole("group", {
      name: "Filter users by role",
    });
    fireEvent.click(within(filterGroup).getByRole("button", { name: "Owner" }));
    expect(screen.getByText("Prof. Vikramaditya Rao")).toBeInTheDocument();
    expect(screen.queryByText("Dr. Ananya Deshmukh")).not.toBeInTheDocument();

    fireEvent.click(
      within(filterGroup).getByRole("button", { name: "All Roles" }),
    );
    expect(screen.getByText("Dr. Ananya Deshmukh")).toBeInTheDocument();

    // Search
    fireEvent.change(screen.getByLabelText("Search directory users"), {
      target: { value: "Meera" },
    });
    expect(screen.getByText("Dr. Meera Krishnan")).toBeInTheDocument();
    expect(screen.queryByText("Dr. Ananya Deshmukh")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search directory users"), {
      target: { value: "" },
    });

    // Provision User modal with Overview Only preset
    fireEvent.click(screen.getByRole("button", { name: "Provision User" }));
    const dialog = screen.getByRole("dialog", { name: "Provision Local User" });
    fireEvent.change(within(dialog).getByLabelText("Full Name"), {
      target: { value: "Dr. Kavita Iyer" },
    });
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: "kavita@acadiq.edu" },
    });
    fireEvent.change(within(dialog).getByLabelText("Department"), {
      target: { value: "School of Computing" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Overview Only/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create User" }));

    expect(screen.getByText("Dr. Kavita Iyer")).toBeInTheDocument();
    const kavitaRow = screen.getByText("Dr. Kavita Iyer").closest("tr")!;
    expect(within(kavitaRow).getByText("1 / 15 modules")).toBeInTheDocument();

    // Open Module Access (01-15) panel and toggle module 02
    fireEvent.click(
      within(kavitaRow).getByRole("button", { name: /1 \/ 15 modules/ }),
    );
    expect(
      screen.getByText(/Module Access \(01–15\) — Dr\. Kavita Iyer/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: /^02\s*Accreditation & Quality$/ }),
    );
    expect(within(kavitaRow).getByText("2 / 15 modules")).toBeInTheDocument();

    // Preview as User & Stop Preview
    fireEvent.click(
      within(kavitaRow).getByRole("button", { name: "Preview as User" }),
    );
    expect(screen.getByText("Live User Preview Active")).toBeInTheDocument();
    const stopButtons = screen.getAllByRole("button", { name: "Stop Preview" });
    fireEvent.click(stopButtons[0]);
    expect(
      screen.queryByText("Live User Preview Active"),
    ).not.toBeInTheDocument();

    // Role-to-Module Permission Policy matrix toggle
    expect(
      screen.getByText("Role-to-Module Permission Policy"),
    ).toBeInTheDocument();
    const guestEditBtn = screen.getByRole("button", { name: "Guest can edit" });
    expect(guestEditBtn).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(guestEditBtn);
    expect(guestEditBtn).toHaveAttribute("aria-pressed", "true");
  });
});
