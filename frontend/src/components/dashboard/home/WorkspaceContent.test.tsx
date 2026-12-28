import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceContent } from "@/components/dashboard/home/WorkspaceContent";
import * as module1 from "@/lib/api/module1";
import { DashboardSessionContext } from "@/lib/session/sessionContext";
import type { Module1Role } from "@/lib/session/useRequireSession";

const mockReplace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: mockReplace, refresh: vi.fn() }),
}));

const SEEN_AT = "2026-12-01T10:00:00.123456Z";

function makeItem(
  id: string,
  overrides: Partial<module1.OwnershipItemRecord> = {},
): module1.OwnershipItemRecord {
  return {
    id,
    code: id,
    title: `Item ${id}`,
    framework: "NAAC",
    owner_id: "me",
    owner_name: "Me",
    deputy_id: null,
    deputy_name: null,
    start_date: "2026-01-01",
    end_date: null,
    open_tasks: 0,
    value_text: "10",
    evidence_note: "old note",
    verified: false,
    last_edited_by: "me",
    last_edited_at: SEEN_AT,
    ...overrides,
  };
}

function renderAs(role: Module1Role, userId = "me") {
  return render(
    <DashboardSessionContext.Provider
      value={{
        status: "authenticated",
        me: {
          user_id: userId,
          institution_name: "College",
          full_name: "Me",
          email: "me@example.edu",
          role,
          is_admin: role === "admin",
          active: true,
          must_change_password: false,
          permissions: [],
        },
        accessToken: "jwt",
        email: "me@example.edu",
        username: null,
        role,
        error: null,
        refresh: vi.fn(),
      }}
    >
      <WorkspaceContent />
    </DashboardSessionContext.Provider>,
  );
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("WorkspaceContent", () => {
  const listItems = vi.fn<typeof module1.listRoleWorkspaceItemsModule1>();

  beforeEach(() => {
    window.sessionStorage.clear();
    mockReplace.mockReset();
    listItems.mockReset().mockResolvedValue({
      ok: true,
      status: 200,
      data: [makeItem("a"), makeItem("b")],
    });
    vi.spyOn(module1, "listRoleWorkspaceItemsModule1").mockImplementation(
      listItems,
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("saves value and note, and clears only that item's draft", async () => {
    const save = vi.spyOn(module1, "saveItemValueModule1").mockResolvedValue({
      ok: true,
      status: 200,
      data: makeItem("a", { value_text: "11", evidence_note: "new note" }),
    });
    const { unmount } = renderAs("owner");
    await screen.findByLabelText("Value for Item a");
    type("Value for Item a", "11");
    type("Evidence note for Item a", "new note");
    type("Value for Item b", "22");
    fireEvent.click(screen.getByRole("button", { name: "Save Item a" }));

    expect(await screen.findByText('Saved "Item a".')).toBeInTheDocument();
    expect(save).toHaveBeenCalledWith("a", "11", "new note");
    expect(screen.getByLabelText("Value for Item b")).toHaveValue("22");
    expect(screen.queryByRole("button", { name: /Verify/ })).toBeNull();

    unmount();
    const second = renderAs("owner");
    await screen.findByText("Unsaved changes restored");
    expect(await screen.findByLabelText("Value for Item b")).toHaveValue("22");
    expect(screen.getByLabelText("Value for Item a")).toHaveValue("10");

    second.unmount();
    renderAs("owner", "someone-else");
    expect(await screen.findByLabelText("Value for Item b")).toHaveValue("10");
    expect(screen.queryByText("Unsaved changes restored")).toBeNull();
  });

  it("keeps typed text and shows the server's message and reference when refused", async () => {
    vi.spyOn(module1, "saveItemValueModule1").mockResolvedValue({
      ok: false,
      status: 403,
      errorCode: "ownership_expired",
      error: 'Save refused: ownership for "Item a" ended on 2026-12-01.',
      referenceCode: "req-7",
    });
    renderAs("owner");
    await screen.findByLabelText("Value for Item a");
    type("Value for Item a", "11");
    fireEvent.click(screen.getByRole("button", { name: "Save Item a" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("ended on 2026-12-01.");
    expect(alert).toHaveTextContent("Reference: req-7");
    expect(screen.getByLabelText("Value for Item a")).toHaveValue("11");
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("shows the session-expired page when the session ends during a save, and restores the text after", async () => {
    window.history.replaceState(null, "", "/home");
    vi.spyOn(module1, "signOutModule1").mockResolvedValue({
      ok: true,
      status: 204,
    });
    vi.spyOn(module1, "saveItemValueModule1").mockResolvedValue({
      ok: false,
      status: 401,
      errorCode: "unauthorized",
    });
    const { unmount } = renderAs("owner");
    await screen.findByLabelText("Value for Item a");
    type("Value for Item a", "11");
    fireEvent.click(screen.getByRole("button", { name: "Save Item a" }));

    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith(
        "/session-expired?next=%2Fhome",
      ),
    );
    unmount();
    renderAs("owner");
    await screen.findByText("Unsaved changes restored");
    expect(await screen.findByLabelText("Value for Item a")).toHaveValue("11");
  });

  it("lets an admin verify any item with a value, including their own", async () => {
    listItems.mockResolvedValue({
      ok: true,
      status: 200,
      data: [makeItem("a"), makeItem("b", { value_text: "" })],
    });
    const verify = vi
      .spyOn(module1, "verifyItemValueModule1")
      .mockResolvedValue({
        ok: true,
        status: 200,
        data: makeItem("a", { verified: true }),
      });
    renderAs("admin");
    const button = await screen.findByRole("button", { name: "Verify Item a" });
    expect(screen.queryByRole("button", { name: "Verify Item b" })).toBeNull();
    expect(screen.queryByText(/cannot verify/i)).toBeNull();

    type("Value for Item a", "12");
    expect(button).toBeDisabled();
    type("Value for Item a", "10");
    fireEvent.click(button);
    expect(await screen.findByText('Verified "Item a".')).toBeInTheDocument();
    expect(verify).toHaveBeenCalledWith("a", SEEN_AT);
    expect(screen.queryByRole("button", { name: "Verify Item a" })).toBeNull();
  });

  it("shows the newer value when it changed before Verify, then verifies that one", async () => {
    const newer = "2026-12-02T09:00:00.654321Z";
    const verify = vi
      .spyOn(module1, "verifyItemValueModule1")
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        errorCode: "value_changed",
        error: "The value changed. Check it and verify again.",
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        data: makeItem("a", { value_text: "99", verified: true }),
      });
    renderAs("admin");
    const button = await screen.findByRole("button", { name: "Verify Item a" });
    listItems.mockResolvedValue({
      ok: true,
      status: 200,
      data: [makeItem("a", { value_text: "99", last_edited_at: newer })],
    });
    fireEvent.click(button);

    await waitFor(() =>
      expect(screen.getByLabelText("Value for Item a")).toHaveValue("99"),
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The value changed.");
    fireEvent.click(screen.getByRole("button", { name: "Verify Item a" }));
    await screen.findByText('Verified "Item a".');
    expect(verify).toHaveBeenLastCalledWith("a", newer);
  });
});
