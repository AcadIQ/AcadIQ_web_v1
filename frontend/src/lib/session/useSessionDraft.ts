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

function readStoredDraft<T extends Record<string, unknown>>(
  storageKey: string,
  userId: string,
): Partial<T> | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { userId?: string; data?: T };
    if (parsed.userId !== userId || !parsed.data) return null;
    const data = sanitizeDraft(parsed.data);
    return Object.keys(data).length > 0 ? data : null;
  } catch {
    return null;
  }
}

function writeStoredDraft(
  storageKey: string,
  userId: string,
  data: Record<string, unknown> | null,
) {
  try {
    if (data === null) {
      window.sessionStorage.removeItem(storageKey);
    } else {
      window.sessionStorage.setItem(
        storageKey,
        JSON.stringify({ userId, data: sanitizeDraft(data) }),
      );
    }
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

interface DraftState<T> {
  /** The user and form this draft belongs to. It is never shown for another one. */
  storageKey: string | null;
  draft: T;
  restored: boolean;
}

/**
 * Persists non-secret form drafts per userId in sessionStorage so that if a
 * session expires mid-edit, the user can sign back in as the same userId and
 * restore their unsaved work. Never restores drafts belonging to a different userId.
 */
export function useSessionDraft<T extends Record<string, unknown>>(
  userId: string | null | undefined,
  scopeKey: string,
  initialValue: T,
) {
  const [initial] = useState<T>(initialValue);
  const storageKey = userId ? buildStorageKey(userId, scopeKey) : null;
  const [state, setState] = useState<DraftState<T>>({
    storageKey,
    draft: initial,
    restored: false,
  });
  const isCurrent = state.storageKey === storageKey;

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const stored =
        storageKey && userId ? readStoredDraft<T>(storageKey, userId) : null;
      setState((prev) => {
        // Text typed in this form before the user was known is theirs: keep it.
        const typed =
          prev.storageKey === null
            ? Object.fromEntries(
                Object.entries(prev.draft).filter(([k, v]) => v !== initial[k]),
              )
            : {};
        const draft = { ...initial, ...stored, ...typed };
        if (storageKey && userId && Object.keys(typed).length > 0) {
          writeStoredDraft(storageKey, userId, draft);
        }
        return { storageKey, draft, restored: stored !== null };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [storageKey, userId, initial]);

  const setDraft = useCallback(
    (updater: T | ((prev: T) => T)) => {
      setState((prev) => {
        const isSameDraft = prev.storageKey === storageKey;
        const base = isSameDraft ? prev.draft : initial;
        const next = typeof updater === "function" ? updater(base) : updater;
        if (storageKey && userId) writeStoredDraft(storageKey, userId, next);
        return {
          storageKey,
          draft: next,
          restored: isSameDraft && prev.restored,
        };
      });
    },
    [storageKey, userId, initial],
  );

  /** Forgets one entry, such as the item that was just saved, and keeps the rest. */
  const clearDraftKey = useCallback(
    (key: string) => {
      setState((prev) => {
        if (prev.storageKey !== storageKey) return prev;
        const next: Record<string, unknown> = { ...prev.draft };
        if (key in initial) {
          next[key] = initial[key];
        } else {
          delete next[key];
        }
        const isEmpty = Object.keys(next).every((k) => next[k] === initial[k]);
        if (storageKey && userId) {
          writeStoredDraft(storageKey, userId, isEmpty ? null : next);
        }
        return {
          storageKey,
          draft: next as T,
          restored: prev.restored && !isEmpty,
        };
      });
    },
    [storageKey, userId, initial],
  );

  const clearDraft = useCallback(() => {
    if (storageKey && userId) writeStoredDraft(storageKey, userId, null);
    setState({ storageKey, draft: initial, restored: false });
  }, [storageKey, userId, initial]);

  return {
    draft: isCurrent ? state.draft : initial,
    setDraft,
    clearDraft,
    clearDraftKey,
    restoredFromDraft: isCurrent && state.restored,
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
