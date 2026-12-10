"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Lock,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import {
  getSupabaseClient,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const { configured, loading: authLoading, email: activeEmail, signOut } =
    useSupabaseAuthStatus();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    const client = getSupabaseClient();
    if (!client) {
      setErrorMessage(
        "Supabase Auth is not configured in this environment. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in frontend/.env.local.",
      );
      return;
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage("Enter both your institutional email and password.");
      return;
    }

    setSubmitting(true);
    try {
      const { error } = await client.auth.signInWithPassword({
        email: trimmedEmail,
        password,
      });

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      setStatusMessage("Signed in successfully. Redirecting to Institutional Overview...");
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to sign in right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    await signOut();
    setStatusMessage("Signed out of institutional session.");
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      {/* Top Brand Header */}
      <header className="bg-[#011F7B] text-white border-b border-white/15 px-4 sm:px-6 py-4">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
          >
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#FFBA09] text-sm font-bold tracking-tight text-[#011F7B]"
            >
              II
            </span>
            <span className="flex flex-col">
              <span className="text-sm font-bold tracking-tight text-white leading-tight">
                AcadIQ
              </span>
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#FFBA09]">
                Institutional Intelligence
              </span>
            </span>
          </Link>

          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
          >
            Executive Overview
            <ArrowRight className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
          </Link>
        </div>
      </header>

      {/* Main Centered Sign-In Surface */}
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md space-y-5">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-sm overflow-hidden">
            <div className="h-[3px] w-full bg-[#011F7B]" aria-hidden="true" />

            <div className="px-6 pt-6 pb-5 border-b border-[#E2E8F0]">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#154CB3]"
                >
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                    Institutional Sign In
                  </h1>
                  <p className="text-xs text-[#64748B]">
                    Authenticate via Supabase Auth for tenant-scoped Go API access
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-5">
              {!configured && (
                <div
                  role="status"
                  className="border-l-[3px] border-[#FFBA09] bg-[#F8FAFC] pl-3.5 pr-3 py-3 text-xs text-[#0F172A] space-y-1.5"
                >
                  <div className="flex items-center gap-2 font-semibold text-[#011F7B]">
                    <AlertCircle className="h-4 w-4 shrink-0 text-[#011F7B]" aria-hidden="true" />
                    Supabase Auth Environment Not Configured
                  </div>
                  <p className="text-[#0F172A] leading-relaxed">
                    Set{" "}
                    <code className="rounded bg-[#FFFFFF] px-1 py-0.5 font-mono text-[11px] text-[#011F7B] border border-[#E2E8F0]">
                      NEXT_PUBLIC_SUPABASE_URL
                    </code>{" "}
                    and{" "}
                    <code className="rounded bg-[#FFFFFF] px-1 py-0.5 font-mono text-[11px] text-[#011F7B] border border-[#E2E8F0]">
                      NEXT_PUBLIC_SUPABASE_ANON_KEY
                    </code>{" "}
                    in <code className="font-mono text-[11px]">frontend/.env.local</code>{" "}
                    to enable live JWT sign-in. You can still preview the dashboard using
                    offline sample data.
                  </p>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 border-l-[3px] border-red-500 bg-red-50 pl-3.5 pr-3 py-2.5 text-xs font-medium text-red-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {statusMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 border-l-[3px] border-[#154CB3] bg-[#F8FAFC] pl-3.5 pr-3 py-2.5 text-xs font-medium text-[#011F7B]"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#154CB3]" aria-hidden="true" />
                  <span>{statusMessage}</span>
                </div>
              )}

              {!authLoading && activeEmail ? (
                <div className="space-y-4">
                  <div className="border-l-[3px] border-[#154CB3] bg-[#F8FAFC] pl-3.5 pr-3 py-3 space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                      Active Institutional Session
                    </div>
                    <div className="text-sm font-semibold text-[#011F7B] break-all">
                      {activeEmail}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <Link
                      href="/dashboard"
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                    >
                      Continue to Institutional Overview
                      <ArrowRight className="h-4 w-4 text-[#FFBA09]" aria-hidden="true" />
                    </Link>

                    <Link
                      href="/dashboard/admin"
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#154CB3]/30 bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#154CB3] transition-colors hover:border-[#154CB3] hover:bg-[#154CB3]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      Open Platform Control Center
                    </Link>

                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-2 text-xs font-semibold text-[#64748B] transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                    >
                      Institutional Email
                    </label>
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      required
                      disabled={!configured || submitting}
                      placeholder="iqac.admin@university.edu"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#64748B]/70 disabled:bg-[#F8FAFC] disabled:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                    >
                      Password
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      disabled={!configured || submitting}
                      placeholder="Enter your password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#64748B]/70 disabled:bg-[#F8FAFC] disabled:text-[#64748B] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={!configured || submitting}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                  >
                    {submitting ? "Signing in..." : "Sign In"}
                    <ArrowRight className="h-4 w-4 text-[#FFBA09]" aria-hidden="true" />
                  </button>
                </form>
              )}

              <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link
                  href="/dashboard"
                  className="font-semibold text-[#154CB3] hover:text-[#011F7B] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] rounded"
                >
                  Preview /dashboard
                </Link>
                <span className="inline-flex items-center gap-1.5 text-[#64748B]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#154CB3]" aria-hidden="true" />
                  RLS &amp; Go API Protected
                </span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
