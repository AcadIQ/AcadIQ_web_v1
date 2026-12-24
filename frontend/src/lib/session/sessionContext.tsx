"use client";

import { createContext, useContext } from "react";
import type { UseRequireSessionResult } from "@/lib/session/useRequireSession";

export const DashboardSessionContext =
  createContext<UseRequireSessionResult | null>(null);

/** The signed-in session, for content rendered inside DashboardShell. */
export function useDashboardSession(): UseRequireSessionResult {
  const session = useContext(DashboardSessionContext);
  if (!session) {
    throw new Error("useDashboardSession must be used inside DashboardShell.");
  }
  return session;
}
