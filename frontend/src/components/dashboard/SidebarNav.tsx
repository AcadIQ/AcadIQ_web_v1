"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Lock, LogIn, LogOut, SlidersHorizontal, UserCheck, X } from "lucide-react";
import { PLATFORMS_MODULES } from "@/data/modulesRegistry";
import {
  useAcadIQControlState,
  type ManagedUserRecord,
} from "@/lib/admin/controlStore";
import { clearAllDraftsForUser } from "@/lib/session/useSessionDraft";
import { useSupabaseAuthStatus } from "@/lib/supabase/client";

export interface SidebarNavProps {
  activeModuleId: number;
  institutionName?: string;
  briefLabel?: string;
  /** Hide the Control Center link from people who cannot open it. */
  showAdminLink?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

interface SidebarContentProps {
  activeModuleId: number;
  pathname: string | null;
  institutionName: string;
  briefLabel: string;
  authEmail: string | null;
  authConfigured: boolean;
  previewUser: ManagedUserRecord | null;
  showAdminLink: boolean;
  onSignOut: () => void;
  showCloseButton?: boolean;
  onCloseMobile?: () => void;
}

function SidebarContent({
  activeModuleId,
  pathname,
  institutionName,
  briefLabel,
  authEmail,
  authConfigured,
  previewUser,
  showAdminLink,
  onSignOut,
  showCloseButton = false,
  onCloseMobile,
}: SidebarContentProps) {
  const navRef = useRef<HTMLElement | null>(null);

  const saveScrollPosition = useCallback(() => {
    if (typeof window === "undefined" || !navRef.current) return;
    try {
      window.sessionStorage.setItem(
        "acadiq_sidebar_scroll_v1",
        String(navRef.current.scrollTop),
      );
    } catch {
      // Ignore storage errors
    }
  }, []);

  useLayoutEffect(() => {
    if (typeof window === "undefined" || !navRef.current) return;
    try {
      const saved = window.sessionStorage.getItem("acadiq_sidebar_scroll_v1");
      if (saved !== null) {
        navRef.current.scrollTop = Number(saved) || 0;
      }
    } catch {
      // Ignore storage errors
    }
  }, [showAdminLink, activeModuleId, pathname]);

  return (
    <div className="flex h-full flex-col bg-[#011F7B] text-white">
      {/* Brand Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/15 px-4 py-4">
        <Link
          href="/dashboard"
          onClick={onCloseMobile}
          className="group flex min-w-0 items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
        >
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#FFBA09] text-sm font-bold tracking-tight text-[#011F7B] shadow-sm transition-transform group-hover:scale-[1.03]"
          >
            II
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-bold tracking-tight text-white leading-tight">
              AcadIQ
            </span>
            <span className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-[#FFBA09]">
              Institutional Intelligence
            </span>
          </span>
        </Link>

        {showCloseButton && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Scrollable Modules Navigation */}
      <nav
        ref={navRef}
        aria-label="Platform modules"
        onScroll={saveScrollPosition}
        className="flex-1 overflow-y-auto px-2 py-3.5"
      >
        <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/75">
          MODULES
        </div>

        <ul className="space-y-0.5">
          {PLATFORMS_MODULES.map((mod) => {
            const isMatchById = mod.id === activeModuleId;
            const isMatchByPath =
              activeModuleId <= 0 &&
              (pathname === mod.href ||
                (mod.href !== "/dashboard" &&
                  Boolean(pathname?.startsWith(`${mod.href}/`))));
            const isActive = isMatchById || isMatchByPath;
            const isLocked = Boolean(
              previewUser && !previewUser.allowedModuleIds.includes(mod.id),
            );

            return (
              <li key={mod.id}>
                <Link
                  href={mod.href}
                  scroll={false}
                  onClick={() => {
                    saveScrollPosition();
                    onCloseMobile?.();
                  }}
                  aria-current={isActive ? "page" : undefined}
                  aria-disabled={isLocked ? "true" : undefined}
                  title={isLocked ? "Restricted for previewed role" : undefined}
                  className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FFBA09] ${
                    isActive
                      ? isLocked
                        ? "bg-white/10 font-semibold text-white/65 ring-1 ring-white/25"
                        : "bg-[#154CB3] font-semibold text-white shadow-xs ring-1 ring-[#FFBA09]/65"
                      : isLocked
                        ? "text-white/45 opacity-60 hover:bg-white/5 hover:text-white/70"
                        : "text-white/85 hover:bg-[#154CB3]/45 hover:text-white"
                  }`}
                >
                  <span
                    className={`w-6 shrink-0 font-mono text-xs tabular-nums ${
                      isActive && !isLocked
                        ? "text-[#FFBA09]"
                        : isLocked
                          ? "text-white/40"
                          : "text-white/70"
                    }`}
                  >
                    {mod.code}
                  </span>
                  <span className="truncate">{mod.navLabel}</span>
                  {isLocked && (
                    <Lock
                      className="ml-auto h-3.5 w-3.5 shrink-0 text-white/45"
                      aria-hidden="true"
                    />
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Platform Administration & Session Links */}
      <div className="border-t border-white/15 px-2 py-2.5 space-y-1">
        <div className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/70">
          ADMINISTRATION
        </div>
        {showAdminLink && (!previewUser || previewUser.role === "admin") && (
          <Link
            href="/dashboard/admin"
            onClick={onCloseMobile}
            aria-current={pathname === "/dashboard/admin" ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-[13px] leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FFBA09] ${
              pathname === "/dashboard/admin"
                ? "bg-[#154CB3] font-semibold text-white shadow-xs ring-1 ring-[#FFBA09]/65"
                : "text-white/90 hover:bg-[#154CB3]/45 hover:text-white"
            }`}
          >
            <span
              className="flex h-5 w-6 shrink-0 items-center justify-center rounded bg-[#FFBA09]/20 text-[#FFBA09]"
              aria-hidden="true"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </span>
            <span className="truncate font-medium">Control Center</span>
          </Link>
        )}

        {authEmail ? (
          <div className="flex items-center justify-between gap-2 rounded-md bg-white/10 px-3 py-2 text-xs">
            <Link
              href="/login"
              onClick={onCloseMobile}
              className="flex min-w-0 items-center gap-2 text-white/95 hover:text-[#FFBA09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09] rounded"
            >
              <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#FFBA09]" aria-hidden="true" />
              <span className="truncate font-medium">{authEmail}</span>
            </Link>
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              title="Sign out"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-white/80 hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            onClick={onCloseMobile}
            aria-current={pathname === "/login" ? "page" : undefined}
            className={`flex items-center justify-between gap-2 rounded-md px-3 py-2 text-[13px] leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#FFBA09] ${
              pathname === "/login"
                ? "bg-[#154CB3] font-semibold text-white shadow-xs ring-1 ring-[#FFBA09]/65"
                : "text-white/90 hover:bg-[#154CB3]/45 hover:text-white"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-5 w-6 shrink-0 items-center justify-center rounded bg-white/10 text-[#FFBA09]"
                aria-hidden="true"
              >
                <LogIn className="h-3.5 w-3.5" />
              </span>
              <span className="truncate font-medium">Sign In</span>
            </span>
            <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white/80">
              {authConfigured ? "Auth" : "Preview"}
            </span>
          </Link>
        )}
      </div>

      {/* Bottom Institution Footer */}
      <div className="border-t border-white/15 px-4 py-3.5">
        <p className="truncate text-xs font-semibold text-white">
          {institutionName}
        </p>
        <p className="mt-0.5 truncate text-xs text-white/75">
          {briefLabel}
        </p>
      </div>
    </div>
  );
}

export function SidebarNav({
  activeModuleId,
  institutionName = "AcadIQ University",
  briefLabel = "Confidential working brief",
  showAdminLink = true,
  mobileOpen = false,
  onCloseMobile,
}: SidebarNavProps) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    user,
    email: authEmail,
    configured: authConfigured,
    signOut,
  } = useSupabaseAuthStatus();
  const userId = user?.id;
  const { state: controlState } = useAcadIQControlState();
  const previewUser = controlState.activePreviewUserId
    ? controlState.managedUsers.find(
        (u) => u.id === controlState.activePreviewUserId,
      ) ?? null
    : null;

  const handleSignOut = useCallback(async () => {
    clearAllDraftsForUser(userId);
    await signOut();
    onCloseMobile?.();
    router.push("/");
    router.refresh();
  }, [signOut, onCloseMobile, router, userId]);

  useEffect(() => {
    if (!mobileOpen || !onCloseMobile) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseMobile();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {/* Desktop Sticky Rail */}
      <aside
        aria-label="Primary module navigation"
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col border-r border-white/10 bg-[#011F7B]"
      >
        <SidebarContent
          activeModuleId={activeModuleId}
          pathname={pathname}
          institutionName={institutionName}
          briefLabel={briefLabel}
          authEmail={authEmail}
          authConfigured={authConfigured}
          previewUser={previewUser}
          showAdminLink={showAdminLink}
          onSignOut={handleSignOut}
        />
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            aria-hidden="true"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-[#0F172A]/60 backdrop-blur-[1px]"
          />
          <aside
            id="mobile-sidebar-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Mobile module navigation"
            className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-[#011F7B] shadow-2xl"
          >
            <SidebarContent
              activeModuleId={activeModuleId}
              pathname={pathname}
              institutionName={institutionName}
              briefLabel={briefLabel}
              authEmail={authEmail}
              authConfigured={authConfigured}
              previewUser={previewUser}
              showAdminLink={showAdminLink}
              onSignOut={handleSignOut}
              showCloseButton
              onCloseMobile={onCloseMobile}
            />
          </aside>
        </div>
      )}
    </>
  );
}

export default SidebarNav;
