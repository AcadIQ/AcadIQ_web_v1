"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  LogOut,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { TurnstileWidget } from "@/components/auth/TurnstileWidget";
import {
  fetchAuthMe,
  type AuthMeResponse,
} from "@/lib/api/auth";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";

export function AuthPortalView() {
  const router = useRouter();
  const {
    loading: authLoading,
    email: activeEmail,
    signOut,
  } = useSupabaseAuthStatus();

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  // Active session server profile
  const [activeMe, setActiveMe] = useState<AuthMeResponse | null>(null);

  // Sign In form state
  const [email, setEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [signInSubmitting, setSignInSubmitting] = useState(false);

  const trimmedEmail = email.trim();

  useEffect(() => {
    if (!activeEmail || !getApiBaseUrl()) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      if (!token || cancelled) {
        return;
      }
      const res = await fetchAuthMe(token);
      if (!cancelled && res.ok && res.data) {
        setActiveMe(res.data);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeEmail]);

  const handleSignInSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    const client = getSupabaseClient();
    if (!client) {
      setErrorMessage(
        "Directory sign-in is currently unavailable in this environment.",
      );
      return;
    }

    if (!trimmedEmail || !signInPassword) {
      setErrorMessage("Enter your email and password.");
      return;
    }

    const apiBaseUrl = getApiBaseUrl();
    setSignInSubmitting(true);

    try {
      const { data: authData, error: authError } =
        await client.auth.signInWithPassword({
          email: trimmedEmail,
          password: signInPassword,
        });

      if (authError) {
        setErrorMessage(authError.message);
        setTurnstileResetKey((prev) => prev + 1);
        return;
      }

      const token =
        authData.session?.access_token ?? (await getSupabaseAccessToken());

      if (apiBaseUrl) {
        if (!token) {
          await client.auth.signOut();
          setErrorMessage("Session token missing. Please sign in again.");
          return;
        }

        const meResult = await fetchAuthMe(token);
        if (!meResult.ok || !meResult.data) {
          await client.auth.signOut();
          setErrorMessage(
            meResult.error ??
              "Unable to verify your institutional role. Access denied.",
          );
          return;
        }

        setActiveMe(meResult.data);
        if (meResult.data.role === "admin") {
          setStatusMessage(
            "Signed in successfully. Redirecting to Platform Control Center...",
          );
          router.push("/dashboard/admin");
          router.refresh();
          return;
        }

        setStatusMessage(
          "Signed in successfully. Redirecting to Institutional Overview...",
        );
        router.push("/dashboard");
        router.refresh();
        return;
      }

      setStatusMessage(
        "Signed in successfully. Redirecting to Institutional Overview...",
      );
      router.push("/dashboard");
      router.refresh();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to sign in right now. Please try again.",
      );
    } finally {
      setSignInSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    await signOut();
    setActiveMe(null);
    setStatusMessage("Signed out of institutional session.");
  };

  const handleForgotPassword = async () => {
    setErrorMessage(null);
    setStatusMessage(null);

    if (!trimmedEmail) {
      setErrorMessage("Enter your institutional email above to reset your password.");
      return;
    }

    const client = getSupabaseClient();
    if (!client) {
      setStatusMessage(
        "Password reset requires an active directory connection. Please contact your institution administrator.",
      );
      return;
    }

    const { error } = await client.auth.resetPasswordForEmail(trimmedEmail);
    if (error) {
      setErrorMessage(error.message);
      return;
    }

    setStatusMessage(
      "If an account exists for that email, a password reset link has been sent.",
    );
  };

  return (
    <div className="relative min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A] antialiased overflow-x-hidden">
      {/* Subtle Ambient Canvas Glow for Glassmorphism Depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 left-1/2 h-[420px] w-[680px] -translate-x-1/2 rounded-full bg-[#154CB3]/[0.05] blur-3xl" />
        <div className="absolute bottom-0 right-1/4 h-[320px] w-[420px] rounded-full bg-[#FFBA09]/[0.06] blur-3xl" />
      </div>

      {/* Plain Brand Top Bar */}
      <header className="sticky top-0 z-20 h-14 bg-[#011F7B]/95 backdrop-blur-md border-b border-white/15" />

      {/* Main Auth Surface */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-md">
          <div className="rounded-2xl bg-white/75 backdrop-blur-md border border-white/80 ring-1 ring-[#E2E8F0]/75 shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden">
            {/* Portal Header */}
            <div className="px-6 sm:px-7 pt-6 pb-5 border-b border-[#E2E8F0]">
              <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                AcadIQ Institutional Access
              </h1>
              <p className="text-xs text-[#64748B] mt-0.5">
                Sign in with your institutional credentials
              </p>
            </div>

            <div className="p-6 sm:p-7 space-y-5">

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/90 px-3.5 py-3 text-xs font-medium text-red-700"
                >
                  <ShieldAlert
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{errorMessage}</span>
                </div>
              )}

              {statusMessage && (
                <div
                  role="status"
                  className="flex items-start gap-2.5 rounded-xl border border-[#154CB3]/25 bg-[#154CB3]/5 px-3.5 py-3 text-xs font-medium text-[#011F7B]"
                >
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#154CB3]"
                    aria-hidden="true"
                  />
                  <span>{statusMessage}</span>
                </div>
              )}

              {!authLoading && activeEmail ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[#E2E8F0] bg-white/80 backdrop-blur-sm px-4 py-3.5 space-y-1.5 shadow-[0_4px_16px_rgba(1,31,123,0.04)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Active Institutional Session
                      </span>
                      {activeMe?.role && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#011F7B]">
                          <UserCheck className="h-3 w-3" aria-hidden="true" />
                          {activeMe.role === "admin"
                            ? "Apex Admin"
                            : activeMe.role}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-[#011F7B] break-all">
                      {activeEmail}
                    </div>
                    {activeMe?.tenant_name && (
                      <div className="text-xs text-[#64748B]">
                        {activeMe.tenant_name}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <Link
                      href="/dashboard"
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)] transition-all hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                    >
                      Continue to Institutional Overview
                      <ArrowRight
                        className="h-4 w-4 text-[#FFBA09]"
                        aria-hidden="true"
                      />
                    </Link>

                    {activeMe?.role === "admin" && (
                      <Link
                        href="/dashboard/admin"
                        className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#154CB3]/30 bg-[#FFFFFF] px-4 py-2.5 text-xs font-semibold text-[#154CB3] transition-all hover:border-[#154CB3] hover:bg-[#154CB3]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                      >
                        Open Platform Control Center
                      </Link>
                    )}

                    <button
                      type="button"
                      onClick={handleSignOut}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-2.5 text-xs font-semibold text-[#64748B] transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  onSubmit={handleSignInSubmit}
                  className="space-y-4"
                  aria-label="Sign In Form"
                >
                  <div>
                    <label
                      htmlFor="signin-email"
                      className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                    >
                      Email
                    </label>
                    <input
                      id="signin-email"
                      type="email"
                      autoComplete="email"
                      required
                      disabled={signInSubmitting}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signin-password"
                      className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                    >
                      Password
                    </label>
                    <input
                      id="signin-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      disabled={signInSubmitting}
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      className="text-xs font-semibold text-[#154CB3] transition-colors hover:text-[#011F7B] hover:underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] rounded cursor-pointer"
                    >
                      Forgot Password
                    </button>
                  </div>

                  <TurnstileWidget
                    onTokenChange={() => {}}
                    resetKey={turnstileResetKey}
                  />

                  <button
                    type="submit"
                    disabled={signInSubmitting}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-3 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)] transition-all hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                  >
                    {signInSubmitting ? "Verifying Credentials..." : "Sign In"}
                    <ArrowRight
                      className="h-4 w-4 text-[#FFBA09]"
                      aria-hidden="true"
                    />
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

export default AuthPortalView;
