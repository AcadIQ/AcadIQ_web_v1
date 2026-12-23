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
});
