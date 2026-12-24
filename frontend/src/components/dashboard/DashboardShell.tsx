"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, Eye, Lock, LogIn, Menu, SlidersHorizontal, UserCheck } from "lucide-react";
import { ChangePasswordView } from "@/components/auth/ChangePasswordView";
import { SidebarNav } from "@/components/dashboard/SidebarNav";
import {
  DEFAULT_INSTITUTION_NAME,
  useAcadIQControlState,
  useDashboardShellMeta,
} from "@/lib/admin/controlStore";
import { useRequireSession } from "@/lib/session/useRequireSession";
import { useSupabaseAuthStatus } from "@/lib/supabase/client";

export interface DashboardShellProps {
  activeModuleId: number;
  moduleEyebrow: string;
  title: string;
  subtitle: string;
  institutionName?: string;
  briefLabel?: string;
  dataLayerStatus?: string;
  requireAdmin?: boolean;
  children?: ReactNode;
}

export function DashboardShell({
  activeModuleId,
  moduleEyebrow,
  title,
  subtitle,
  institutionName = DEFAULT_INSTITUTION_NAME,
  briefLabel = "Confidential working brief",
  dataLayerStatus = "Live Data Layer",
  requireAdmin,
  children,
}: DashboardShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [adminNoticeDismissed, setAdminNoticeDismissed] = useState(false);
  const adminRequiredNotice = useSyncExternalStore(
    (onStoreChange) => {
      if (typeof window === "undefined") {
        return () => {};
      }
      window.addEventListener("popstate", onStoreChange);
      return () => window.removeEventListener("popstate", onStoreChange);
    },
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("notice") === "admin_required",
    () => false,
  );

  const {
    status: sessionStatus,
    me,
    accessToken,
    email: sessionEmail,
    username: sessionUsername,
    refresh: refreshSession,
  } = useRequireSession({
    requireAdmin: requireAdmin ?? activeModuleId <= 0,
  });

  const preferredInstitutionName =
    me?.institution_name?.trim() ||
    institutionName.trim() ||
    DEFAULT_INSTITUTION_NAME;

  const {
    institutionName: controlInstitutionName,
    dataLayerStatus: effectiveDataLayerStatus,
  } = useDashboardShellMeta(preferredInstitutionName, dataLayerStatus);
  const effectiveInstitutionName =
    controlInstitutionName.trim() || preferredInstitutionName;

  const { state: controlState, commitState } = useAcadIQControlState();
  const previewUser = controlState.activePreviewUserId
    ? controlState.managedUsers.find(
        (u) => u.id === controlState.activePreviewUserId,
      ) ?? null
    : null;
  const isModuleRestricted = Boolean(
    previewUser &&
      activeModuleId > 0 &&
      !previewUser.allowedModuleIds.includes(activeModuleId),
  );
  const handleReturnToAdmin = () => {
    commitState(
      (prev) => ({
        ...prev,
        activePreviewUserId: null,
      }),
      {
        action: "Exited user access preview",
        target: previewUser?.fullName ?? "Admin View",
      },
    );
  };
  const { email: authEmail } = useSupabaseAuthStatus();

  if (sessionStatus === "loading") {
    return (
      <div
        role="status"
        aria-live="polite"
        className="min-h-screen flex items-center justify-center bg-[#F8FAFC] px-4 text-sm font-medium text-[#011F7B]"
      >
        Verifying institutional session...
      </div>
    );
  }

  if (sessionStatus === "must_change_password") {
    return (
      <ChangePasswordView
        accessToken={accessToken ?? ""}
        email={sessionEmail ?? ""}
        username={sessionUsername}
        onSuccess={() => {
          void refreshSession();
        }}
      />
    );
  }

  if (sessionStatus === "unauthenticated" || sessionStatus === "forbidden_admin") {
    return null;
  }

  const code =
    activeModuleId <= 0
      ? "AD"
      : String(activeModuleId).padStart(2, "0");
  const displayEmail = sessionEmail ?? authEmail;
  const activeRoleLabel = previewUser
    ? previewUser.role
    : me?.is_admin
      ? "Admin"
      : me?.role ?? null;

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] bg-[radial-gradient(ellipse_at_top_right,_rgba(21,76,179,0.05),_transparent_55%),radial-gradient(ellipse_at_bottom_left,_rgba(255,186,9,0.04),_transparent_50%)] text-[#0F172A]">
      <SidebarNav
        activeModuleId={activeModuleId}
        institutionName={effectiveInstitutionName}
        briefLabel={briefLabel}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Top Bar */}
        <div className="lg:hidden sticky top-0 z-30 flex items-center justify-between gap-3 bg-[#011F7B]/95 backdrop-blur-md text-white px-4 py-3 border-b border-white/15">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-sidebar-drawer"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <Link
              href="/dashboard"
              className="flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
            >
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#FFBA09] text-xs font-bold tracking-tight text-[#011F7B]"
              >
                II
              </span>
              <span className="truncate text-[11px] font-semibold uppercase tracking-[0.12em] text-white">
                INSTITUTIONAL INTELLIGENCE
              </span>
            </Link>
          </div>

          <span className="shrink-0 rounded border border-white/20 bg-white/10 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-white">
            {code}
          </span>
        </div>

        {/* Top Context Header */}
        <header className="bg-white/75 backdrop-blur-md border-b border-[#E2E8F0] shadow-[0_8px_28px_rgba(1,31,123,0.04)] px-4 sm:px-6 lg:px-8 py-5 sm:py-6">
          <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center rounded-lg bg-[#011F7B] px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-white shadow-[0_6px_14px_rgba(1,31,123,0.14),inset_0_1px_2px_rgba(255,255,255,0.28)]">
                  {code}
                </span>
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#154CB3]">
                  {moduleEyebrow}
                </span>
              </div>

              <h1 className="mt-1.5 text-2xl sm:text-[26px] font-bold tracking-tight text-[#0F172A] text-balance">
                {title}
              </h1>

              <p className="mt-1 max-w-3xl text-sm text-[#64748B]">
                {subtitle}
              </p>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-2 lg:items-end lg:text-right">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white/80 px-2.5 py-1 text-xs font-medium text-[#0F172A]">
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[#FFBA09]"
                  />
                  {effectiveDataLayerStatus}
                </span>

                {activeRoleLabel && (
                  <span
                    data-testid="dashboard-role-badge"
                    className="inline-flex items-center rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-[#011F7B]"
                  >
                    {activeRoleLabel}
                  </span>
                )}

                {activeModuleId > 0 &&
                  (!me || me.is_admin) &&
                  (!previewUser || previewUser.role === "admin") && (
                    <Link
                      href="/dashboard/admin"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white/80 px-3 py-1 text-xs font-semibold text-[#011F7B] transition-colors hover:border-[#154CB3]/40 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      <SlidersHorizontal className="h-3 w-3 text-[#154CB3]" aria-hidden="true" />
                      Control Center
                    </Link>
                  )}

                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#154CB3]/25 bg-white px-3 py-1 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                >
                  {displayEmail ? (
                    <>
                      <UserCheck className="h-3 w-3" aria-hidden="true" />
                      <span className="max-w-[160px] truncate">{displayEmail}</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="h-3 w-3" aria-hidden="true" />
                      Sign In
                    </>
                  )}
                </Link>
              </div>

              <div className="space-y-0.5">
                <p
                  className="max-w-[280px] truncate text-xs font-semibold text-[#0F172A]"
                  title={effectiveInstitutionName}
                >
                  {effectiveInstitutionName}
                </p>
                <p className="text-xs text-[#64748B]">
                  Institutional Intelligence Platform — {briefLabel}
                </p>
              </div>
            </div>
          </div>
        </header>

        {/* Main Content Area */}
        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 sm:py-8 max-w-[1440px] w-full mx-auto">
          {previewUser && (
            <div
              role="status"
              className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/[0.06] px-4 py-2.5 text-xs text-[#0F172A]"
            >
              <span className="inline-flex items-center gap-2 font-medium">
                <Eye className="h-4 w-4 shrink-0 text-[#154CB3]" aria-hidden="true" />
                <span>
                  Previewing as{" "}
                  <strong className="font-semibold text-[#011F7B]">
                    {previewUser.fullName}
                  </strong>{" "}
                  <span className="text-[#64748B]">({previewUser.role})</span>
                </span>
              </span>
              <button
                type="button"
                onClick={handleReturnToAdmin}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#154CB3]/25 bg-white px-3 py-1 text-xs font-semibold text-[#011F7B] shadow-xs transition-colors hover:border-[#154CB3]/50 hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
              >
                Return to Admin
              </button>
            </div>
          )}
          {adminRequiredNotice && !adminNoticeDismissed && (
            <div
              role="status"
              className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-[#FFBA09]/65 bg-[#FFBA09]/15 px-4 py-3 text-xs font-medium text-[#0F172A]"
            >
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#011F7B]" aria-hidden="true" />
                Administrator privileges are required to open that page.
              </span>
              <button
                type="button"
                onClick={() => setAdminNoticeDismissed(true)}
                className="font-semibold text-[#011F7B] hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}
          {isModuleRestricted ? (
            <section
              aria-label="Access Restricted"
              className="mx-auto max-w-xl rounded-2xl border border-[#E2E8F0] bg-white/85 p-8 text-center shadow-[0_8px_28px_rgba(1,31,123,0.06)] backdrop-blur-md"
            >
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#011F7B]/10 text-[#011F7B]">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-lg font-bold tracking-tight text-[#0F172A]">
                Access Restricted
              </h2>
              <p className="mt-2 text-sm text-[#64748B]">
                Previewing as {previewUser?.fullName} ({previewUser?.role}). This
                account does not have access to Module {code} ({title}).
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/dashboard"
                  className="inline-flex items-center justify-center rounded-lg bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                >
                  Back to Institutional Overview
                </Link>
                <button
                  type="button"
                  onClick={handleReturnToAdmin}
                  className="inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                >
                  Return to Admin
                </button>
              </div>
            </section>
          ) : (
            children
          )}
        </main>

        {/* Bottom Platform Footer */}
        <footer className="mt-auto border-t border-[#E2E8F0] bg-white/75 backdrop-blur-md px-4 sm:px-6 lg:px-8 py-4">
          <div className="mx-auto flex w-full max-w-[1440px] flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
            <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
              INSTITUTIONAL INTELLIGENCE PLATFORM
            </span>

            <div className="flex items-center gap-2.5">
              <span>
                {activeModuleId <= 0 ? "Control Center" : `Module ${code}`} &middot;{" "}
                {title}
              </span>
              <span aria-hidden="true" className="text-[#E2E8F0]">
                |
              </span>
              <span className="font-mono font-semibold tabular-nums text-[#011F7B]">
                {code}
              </span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default DashboardShell;
