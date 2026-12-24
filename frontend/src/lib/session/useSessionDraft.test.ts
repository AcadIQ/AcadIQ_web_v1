import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllDraftsForUser,
  useSessionDraft,
} from "@/lib/session/useSessionDraft";

describe("useSessionDraft", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("saves non-secret drafts per userId and restores only for the same userId", async () => {
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) =>
        useSessionDraft(userId, "test_scope", {
          itemValue: "",
          password: "",
        }),
      { initialProps: { userId: "user-1" as string | null } }
    );

    act(() => {
      result.current.setDraft({ itemValue: "92%", password: "secret" });
    });

    // Different user should NOT see user-1's draft
    rerender({ userId: "user-2" });
    expect(result.current.restoredFromDraft).toBe(false);

    // Same user-1 should restore non-secret draft without secret fields
    const { result: restored } = renderHook(() =>
      useSessionDraft("user-1", "test_scope", {
        itemValue: "",
        password: "",
      })
    );
    await waitFor(() => {
      expect(restored.current.restoredFromDraft).toBe(true);
    });
    expect(restored.current.draft.itemValue).toBe("92%");
    expect(restored.current.draft.password).toBe("");

    act(() => {
      clearAllDraftsForUser("user-1");
    });

    const { result: afterClear } = renderHook(() =>
      useSessionDraft("user-1", "test_scope", {
        itemValue: "",
        password: "",
      })
    );
    expect(afterClear.current.restoredFromDraft).toBe(false);
    expect(afterClear.current.draft.itemValue).toBe("");
  });

  it("clears one entry and keeps the others", async () => {
    const initial: Record<string, string> = {};
    const open = () =>
      renderHook(() => useSessionDraft("user-1", "items", initial));
    const { result } = open();
    await act(async () => {});
    act(() => result.current.setDraft({ a: "1", b: "2" }));
    act(() => result.current.clearDraftKey("a"));
    expect(result.current.draft).toEqual({ b: "2" });

    const { result: again } = open();
    await waitFor(() => expect(again.current.draft).toEqual({ b: "2" }));

    act(() => again.current.clearDraftKey("b"));
    expect(window.sessionStorage.length).toBe(0);
  });

  it("never exposes one user's draft while switching to another", async () => {
    const seen: unknown[] = [];
    const initial = { note: "" };
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string }) => {
        const session = useSessionDraft(userId, "items", initial);
        if (userId === "user-2") seen.push(session.draft.note);
        return session;
      },
      { initialProps: { userId: "user-1" } },
    );
    await act(async () => {});
    act(() => result.current.setDraft({ note: "private" }));
    expect(result.current.draft.note).toBe("private");
    rerender({ userId: "user-2" });
    await act(async () => {});
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain("private");
  });

  it("keeps text typed before the user is known, but not after a sign-out", async () => {
    const initial = { note: "" };
    const { result, rerender } = renderHook(
      ({ userId }: { userId: string | null }) =>
        useSessionDraft(userId, "items", initial),
      { initialProps: { userId: null as string | null } },
    );
    await act(async () => {});
    act(() => result.current.setDraft({ note: "early" }));
    rerender({ userId: "user-1" });
    await act(async () => {});
    expect(result.current.draft.note).toBe("early");

    rerender({ userId: null });
    await act(async () => {});
    rerender({ userId: "user-2" });
    await act(async () => {});
    expect(result.current.draft.note).toBe("");
  });
});
