"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { signOutModule1 } from "@/lib/api/module1";
import { buildLoginPath } from "@/lib/session/sessionRedirect";

/**
 * Handles replies that mean the session can no longer be used. Returns true
 * when it is sending the person to sign-in, so the caller should stop.
 * Drafts stay in storage and come back once the same person signs in.
 */
export function useAuthErrorHandler() {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  return useCallback(
    (result: { status?: number; errorCode?: string }): boolean => {
      if (result.errorCode === "password_change_required") {
        routerRef.current.replace(buildLoginPath());
        return true;
      }
      const reason =
        result.status === 401
          ? "session_ended"
          : result.errorCode === "account_inactive"
            ? "account_inactive"
            : null;
      if (!reason) return false;

      // Read the current page first: signing out can already start a redirect.
      const target = buildLoginPath(reason);
      void signOutModule1().then(() => routerRef.current.replace(target));
      return true;
    },
    [],
  );
}
