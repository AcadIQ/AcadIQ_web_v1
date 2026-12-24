"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  toRequestFailure,
  type ApiResult,
  type RequestFailure,
} from "@/lib/api/request";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";

/**
 * Loads data when the page is shown and again on `reload`. Older replies are
 * ignored, and data already on screen stays there while it reloads.
 * `load` must be stable: a module function or a `useCallback`.
 */
export function useApiResource<T>(
  load: () => Promise<ApiResult<T>>,
  fallbackMessage: string,
) {
  const handleAuthError = useAuthErrorHandler();
  const [data, setData] = useState<T | null>(null);
  const [failure, setFailure] = useState<RequestFailure | null>(null);
  const runRef = useRef(0);

  const reload = useCallback(async () => {
    const run = ++runRef.current;
    const result = await load();
    if (run !== runRef.current || handleAuthError(result)) return;
    if (result.ok && result.data !== undefined) {
      setData(result.data);
      setFailure(null);
    } else {
      setFailure(toRequestFailure(result, fallbackMessage));
    }
  }, [load, handleAuthError, fallbackMessage]);

  useEffect(() => {
    void Promise.resolve().then(reload);
    return () => {
      runRef.current += 1;
    };
  }, [reload]);

  return {
    data,
    setData,
    failure,
    loading: data === null && failure === null,
    reload,
  };
}
