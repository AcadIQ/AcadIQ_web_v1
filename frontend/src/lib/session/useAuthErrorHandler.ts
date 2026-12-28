"use client";

import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { signOutModule1 } from "@/lib/api/module1";
import { buildLoginPath, getRefusalPath } from "@/lib/session/sessionRedirect";

/**
 * Handles replies that mean the session can no longer be used. Returns true
 * when it is sending the person to the page that says why, so the caller should stop.
 * Drafts stay in storage and come back once the same person signs in.
 */
export function useAuthErrorHandler() {
  const router = useRouter();
  const routerRef = useRef(router);
  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  return useCallback(
    (result: { status?: number; errorCode?: string; referenceCode?: string }): boolean => {
      if (result.errorCode === "password_change_required") {
        routerRef.current.replace(buildLoginPath());
        return true;
      }
      // Read the current page first: signing out can already start a redirect.
      const target = getRefusalPath(result);
      if (!target) return false;

      void signOutModule1().then(() => routerRef.current.replace(target));
      return true;
    },
    [],
  );
}
