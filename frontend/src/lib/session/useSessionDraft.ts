"use client";

import { useCallback, useEffect, useState } from "react";

const DRAFT_STORAGE_PREFIX = "acadiq_m1_draft_v1";
const SECRET_KEY_PATTERN = /(password|token|secret|turnstile|pin|otp)/i;

function buildStorageKey(userId: string, scopeKey: string): string {
  return `${DRAFT_STORAGE_PREFIX}:${userId}:${scopeKey}`;
}

function sanitizeDraft<T extends Record<string, unknown>>(value: T): Partial<T> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!SECRET_KEY_PATTERN.test(k)) {
      safe[k] = v;
    }
  }
  return safe as Partial<T>;
}

/**
 * Persists non-secret form drafts per userId in sessionStorage so that if a
 * session expires mid-edit, the user can sign back in as the same userId and
 * restore their unsaved work. Never restores drafts belonging to a different userId.
 */
export function useSessionDraft<T extends Record<string, unknown>>(
  userId: string | null | undefined,
  scopeKey: string,
  initialValue: T
) {
  const [draft, setDraft] = useState<T>(initialValue);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      if (!userId || typeof window === "undefined") {
        setRestoredFromDraft(false);
        return;
      }
      try {
        const raw = window.sessionStorage.getItem(buildStorageKey(userId, scopeKey));
        if (!raw) {
          setRestoredFromDraft(false);
          return;
        }
        const parsed = JSON.parse(raw) as { userId?: string; data?: Partial<T> };
        if (parsed.userId !== userId || !parsed.data) {
          setRestoredFromDraft(false);
          return;
        }
        setDraft((prev) => ({ ...prev, ...sanitizeDraft(parsed.data as T) }));
        setRestoredFromDraft(true);
      } catch {
        setRestoredFromDraft(false);
      }
    });
  }, [userId, scopeKey]);

  const updateDraft = useCallback(
    (updater: T | ((prev: T) => T)) => {
      setDraft((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (userId && typeof window !== "undefined") {
          try {
            window.sessionStorage.setItem(
              buildStorageKey(userId, scopeKey),
              JSON.stringify({ userId, data: sanitizeDraft(next) })
            );
          } catch {
            // Ignore storage quota errors
          }
        }
        return next;
      });
    },
    [userId, scopeKey]
  );

  const clearDraft = useCallback(() => {
    setDraft(initialValue);
    setRestoredFromDraft(false);
    if (userId && typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(buildStorageKey(userId, scopeKey));
      } catch {
        // Ignore storage errors
      }
    }
  }, [initialValue, userId, scopeKey]);

  return {
    draft,
    setDraft: updateDraft,
    clearDraft,
    restoredFromDraft,
  };
}

export function clearAllDraftsForUser(userId: string | null | undefined) {
  if (!userId || typeof window === "undefined") return;
  try {
    const prefix = `${DRAFT_STORAGE_PREFIX}:${userId}:`;
    const keysToDelete: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(prefix)) {
        keysToDelete.push(key);
      }
    }
    for (const k of keysToDelete) {
      window.sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}
