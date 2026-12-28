"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Clock,
  KeyRound,
  LogIn,
  SearchX,
  ShieldAlert,
  UserX,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { getSafeNextPath } from "@/lib/session/sessionRedirect";

const ICONS = {
  signIn: LogIn,
  expired: Clock,
  denied: ShieldAlert,
  disabled: UserX,
  password: KeyRound,
  missing: SearchX,
  failed: AlertTriangle,
  offline: WifiOff,
} satisfies Record<string, LucideIcon>;

const PRIMARY =
  "inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#011F7B]";
const SECONDARY =
  "inline-flex cursor-pointer items-center justify-center rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#011F7B]";

export interface StatusAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface StatusPageProps {
  icon: keyof typeof ICONS;
  title: string;
  /** What happened. */
  message: ReactNode;
  /** What to do next. */
  next: string;
  reference?: string | null;
  /** The first one is the main action. */
  actions: StatusAction[];
}

/** A full-screen explanation of why someone cannot carry on, and what to do. */
export function StatusPage({ icon, title, message, next, reference, actions }: StatusPageProps) {
  const Icon = ICONS[icon];
  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="bg-[#011F7B] text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <p className="mx-auto w-full max-w-5xl text-sm font-bold tracking-tight">AcadIQ</p>
      </header>
      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_8px_28px_rgba(1,31,123,0.06)] p-7 text-center space-y-4">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#011F7B] border border-[#C7D2FE]">
            <Icon className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold">{title}</h1>
          <p className="text-sm text-[#475569] leading-relaxed">{message}</p>
          <p className="text-sm text-[#475569] leading-relaxed">{next}</p>
          {reference && (
            <p className="font-mono text-xs text-[#475569]">Reference: {reference}</p>
          )}
          <div className="pt-2 flex flex-col sm:flex-row gap-2.5 justify-center">
            {actions.map(({ label, href, onClick }, index) =>
              href ? (
                <Link key={label} href={href} className={index === 0 ? PRIMARY : SECONDARY}>
                  {label}
                </Link>
              ) : (
                <button key={label} type="button" onClick={onClick} className={index === 0 ? PRIMARY : SECONDARY}>
                  {label}
                </button>
              ),
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

/** Reads the query string after the page is shown, so it needs no Suspense boundary. */
export function useStatusQuery() {
  const [query, setQuery] = useState<{ reason: string | null; reference: string | null; loginHref: string }>({
    reason: null,
    reference: null,
    loginHref: "/login",
  });
  useEffect(() => {
    queueMicrotask(() => {
      const params = new URLSearchParams(window.location.search);
      const ref = params.get("ref") ?? "";
      const next = getSafeNextPath(params.get("next"));
      setQuery({
        reason: params.get("reason"),
        // Only something shaped like a reference code is ever shown.
        reference: /^[\w-]{1,64}$/.test(ref) ? ref : null,
        loginHref: next ? `/login?next=${encodeURIComponent(next)}` : "/login",
      });
    });
  }, []);
  return query;
}
