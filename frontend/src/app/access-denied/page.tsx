"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldAlert, ArrowLeft } from "lucide-react";

export default function AccessDeniedPage() {
  const [reason, setReason] = useState<string | null>(null);
  const [reference, setReference] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    queueMicrotask(() => {
      const params = new URLSearchParams(window.location.search);
      setReason(params.get("reason"));
      const ref = params.get("ref") ?? "";
      setReference(/^[\w-]{1,64}$/.test(ref) ? ref : null);
    });
  }, []);

  const explanation =
    reason === "admin_required"
      ? "Administrator access is required to view that screen."
      : reason === "role_forbidden"
        ? "Your current role does not have permission to view that screen."
        : "You do not have permission to access this area.";

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="bg-[#011F7B] text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <Link href="/home" className="text-sm font-bold tracking-tight">
            AcadIQ <span className="text-[#FFBA09]">· Access Control</span>
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_8px_28px_rgba(1,31,123,0.06)] p-7 text-center space-y-4">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-700 border border-rose-200">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold text-[#0F172A]">Access Denied</h1>
          <p className="text-sm text-[#64748B] leading-relaxed">{explanation}</p>
          {reference && (
            <p className="font-mono text-xs text-[#64748B]">
              Reference: {reference}
            </p>
          )}
          <div className="pt-2 flex flex-col sm:flex-row gap-2.5 justify-center">
            <Link
              href="/home"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Go to my home
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center justify-center rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              Sign in as another user
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
