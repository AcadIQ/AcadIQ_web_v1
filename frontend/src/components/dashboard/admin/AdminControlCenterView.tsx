"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldAlert, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { fetchAuthMe } from "@/lib/api/auth";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  getSupabaseAccessToken,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";
import { UsersTab } from "./UsersTab";

/**
 * Administration workspace: checks that the signed-in person is an admin, then
 * shows the people and access screen.
 */
export function AdminControlCenterView() {
  const { user, loading: authLoading } = useSupabaseAuthStatus();
  const [roleCheck, setRoleCheck] = useState<{
    userId: string;
    role: string | null;
    forbidden: boolean;
    reason?: string;
  } | null>(null);

  const apiBaseUrl = getApiBaseUrl();

  useEffect(() => {
    if (authLoading || !user || !apiBaseUrl) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      if (!token || cancelled) {
        if (!cancelled) {
          setRoleCheck({
            userId: user.id,
            role: null,
            forbidden: true,
            reason: "Missing session token for Apex Admin verification.",
          });
        }
        return;
      }

      const res = await fetchAuthMe(token);
      if (cancelled) {
        return;
      }

      if (!res.ok || !res.data) {
        setRoleCheck({
          userId: user.id,
          role: null,
          forbidden: true,
          reason:
            res.error ??
            "Your account could not be verified for Apex Admin access.",
        });
        return;
      }

      setRoleCheck({
        userId: user.id,
        role: res.data.role,
        forbidden: res.data.role !== "admin",
        reason:
          res.data.role !== "admin"
            ? `Signed in as "${res.data.role}". Only Apex Admin accounts can manage people and access.`
            : undefined,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, user, apiBaseUrl]);

  const isCheckingAuth =
    Boolean(apiBaseUrl) &&
    (authLoading || (Boolean(user) && roleCheck?.userId !== user?.id));

  const isForbidden =
    user !== null &&
    Boolean(apiBaseUrl) &&
    roleCheck !== null &&
    roleCheck.userId === user.id &&
    roleCheck.forbidden;

  if (isCheckingAuth) {
    return (
      <Card accentColor="primary" className="p-6">
        <div className="flex items-center gap-3 text-sm font-medium text-[#011F7B]">
          <ShieldCheck className="h-5 w-5 text-[#154CB3]" aria-hidden="true" />
          <span>Verifying Apex Admin authorization...</span>
        </div>
      </Card>
    );
  }

  if (isForbidden) {
    return (
      <Card accentColor="primary" className="p-6 sm:p-8 max-w-2xl">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-red-200 bg-red-50 text-red-700"
          >
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div className="space-y-3">
            <div className="inline-flex items-center rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-red-700">
              HTTP 403 &middot; Restricted Console
            </div>
            <h2 className="text-lg font-bold tracking-tight text-[#0F172A]">
              403 Apex Admin Access Required
            </h2>
            <p className="text-sm text-[#64748B] leading-relaxed">
              {roleCheck?.reason ??
                "You do not have Apex Admin privileges to manage people and access."}
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-3">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
                Back to Institutional Overview
              </Link>
            </div>
          </div>
        </div>
      </Card>
    );
  }

  return <UsersTab currentUserId={roleCheck?.userId} />;
}

export default AdminControlCenterView;
