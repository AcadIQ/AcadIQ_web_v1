"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from "lucide-react";
import { TurnstileWidget } from "@/components/auth/TurnstileWidget";
import {
  fetchAuthMe,
  resolveLoginWithApi,
  signUpWithApi,
  type AuthMeResponse,
} from "@/lib/api/auth";
import { getApiBaseUrl } from "@/lib/api/overview";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";

type AuthTab = "signin" | "signup";
type AccessMode = "user" | "admin";

export function AuthPortalView() {
  const router = useRouter();
  const {
    configured,
    loading: authLoading,
    email: activeEmail,
    signOut,
  } = useSupabaseAuthStatus();

  const [activeTab, setActiveTab] = useState<AuthTab>("signin");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  // Active session server profile
  const [activeMe, setActiveMe] = useState<AuthMeResponse | null>(null);

  // Sign In form state
  const [identifier, setIdentifier] = useState("");
  const [signInInstitutionSlug, setSignInInstitutionSlug] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [accessMode, setAccessMode] = useState<AccessMode>("user");
  const [signInSubmitting, setSignInSubmitting] = useState(false);

  // Sign Up form state
  const [fullName, setFullName] = useState("");
  const [signUpUsername, setSignUpUsername] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpInstitutionSlug, setSignUpInstitutionSlug] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [accountType, setAccountType] = useState<AccessMode>("user");
  const [adminCode, setAdminCode] = useState("");
  const [signUpSubmitting, setSignUpSubmitting] = useState(false);

  const trimmedIdentifier = identifier.trim();
  const showInstitutionSlugForSignIn =
    trimmedIdentifier.length > 0 && !trimmedIdentifier.includes("@");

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

  const handleTabSwitch = useCallback((tab: AuthTab) => {
    setActiveTab(tab);
    setErrorMessage(null);
    setStatusMessage(null);
    setTurnstileResetKey((prev) => prev + 1);
  }, []);

  const handleSignInSubmit = async (event: FormEvent<HTMLFormElement>) => {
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

    if (!trimmedIdentifier || !signInPassword) {
      setErrorMessage("Enter your email or username and password.");
      return;
    }

    const apiBaseUrl = getApiBaseUrl();
    setSignInSubmitting(true);

    try {
      let resolvedEmail = trimmedIdentifier;

      if (!trimmedIdentifier.includes("@")) {
        if (!apiBaseUrl) {
          setErrorMessage(
            "Username sign-in requires NEXT_PUBLIC_API_BASE_URL to be configured, or sign in with your institutional email.",
          );
          return;
        }

        const resolved = await resolveLoginWithApi({
          username: trimmedIdentifier,
          institutionSlug: signInInstitutionSlug,
          turnstileToken,
        });

        if (!resolved.ok || !resolved.data?.email) {
          setErrorMessage(
            resolved.error ?? "Unable to resolve username for sign-in.",
          );
          setTurnstileResetKey((prev) => prev + 1);
          return;
        }
        resolvedEmail = resolved.data.email;
      }

      const { data: authData, error: authError } =
        await client.auth.signInWithPassword({
          email: resolvedEmail,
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

        const serverRole = meResult.data.role;
        if (accessMode === "admin" && serverRole !== "admin") {
          await client.auth.signOut();
          setActiveMe(null);
          setErrorMessage(
            "Access denied: this account does not have Apex Admin privileges.",
          );
          return;
        }

        setActiveMe(meResult.data);
        if (serverRole === "admin") {
          setStatusMessage(
            "Apex Admin verified. Redirecting to Platform Control Center...",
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

      // Fail closed for Apex Admin when Go API verification URL is unavailable.
      if (accessMode === "admin") {
        await client.auth.signOut();
        setActiveMe(null);
        setErrorMessage(
          "Apex Admin verification requires NEXT_PUBLIC_API_BASE_URL to be configured.",
        );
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

  const handleSignUpSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (
      !fullName.trim() ||
      !signUpUsername.trim() ||
      !signUpEmail.trim() ||
      !signUpInstitutionSlug.trim() ||
      !signUpPassword ||
      !confirmPassword
    ) {
      setErrorMessage("Complete all required registration fields.");
      return;
    }

    if (signUpPassword.length < 8) {
      setErrorMessage("Password must be at least 8 characters long.");
      return;
    }

    if (signUpPassword !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    if (accountType === "admin" && !adminCode.trim()) {
      setErrorMessage(
        "Admin Authorization Code is required for Apex Admin registration.",
      );
      return;
    }

    setSignUpSubmitting(true);
    try {
      const res = await signUpWithApi({
        fullName,
        username: signUpUsername,
        email: signUpEmail,
        institutionSlug: signUpInstitutionSlug,
        password: signUpPassword,
        accountType,
        adminCode: accountType === "admin" ? adminCode : undefined,
        turnstileToken,
      });

      if (!res.ok) {
        if (res.status === 403) {
          setErrorMessage(
            res.error ??
              "Access denied (403): Invalid Admin Authorization Code. Account was not created.",
          );
        } else {
          setErrorMessage(
            res.error ?? "Unable to complete registration. Please check inputs.",
          );
        }
        setTurnstileResetKey((prev) => prev + 1);
        return;
      }

      setIdentifier(signUpEmail.trim());
      setAccessMode(accountType);
      setSignInPassword("");
      setSignUpPassword("");
      setConfirmPassword("");
      setAdminCode("");
      setActiveTab("signin");
      setTurnstileResetKey((prev) => prev + 1);
      setStatusMessage(
        res.data?.message ??
          "Account registered. Sign in with your institutional credentials to continue.",
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to complete registration right now.",
      );
    } finally {
      setSignUpSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    await signOut();
    setActiveMe(null);
    setStatusMessage("Signed out of institutional session.");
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

      {/* Brand Top Header */}
      <header className="sticky top-0 z-20 bg-[#011F7B]/95 backdrop-blur-md text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-3 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
          >
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#FFBA09] text-sm font-bold tracking-tight text-[#011F7B] shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.85)]"
            >
              II
            </span>
            <span className="flex flex-col">
              <span className="text-sm font-bold tracking-tight text-white leading-tight">
                AcadIQ
              </span>
              <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.08em] text-[#FFBA09]">
                Institutional Intelligence
              </span>
            </span>
          </Link>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 backdrop-blur-sm px-3.5 py-1 text-xs font-semibold text-white">
            <ShieldCheck
              className="h-3.5 w-3.5 text-[#FFBA09]"
              aria-hidden="true"
            />
            Tenant-Scoped Access Portal
          </span>
        </div>
      </header>

      {/* Main Auth Surface */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-lg space-y-6">
          <div className="rounded-2xl bg-white/75 backdrop-blur-md border border-white/80 shadow-[0_8px_28px_rgba(1,31,123,0.06)] ring-1 ring-[#E2E8F0]/80 overflow-hidden">
            <div
              className="h-[3px] w-full bg-gradient-to-r from-[#011F7B] via-[#154CB3] to-[#FFBA09]"
              aria-hidden="true"
            />

            {/* Portal Header */}
            <div className="px-6 sm:px-7 pt-6 pb-5 border-b border-[#E2E8F0]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden="true"
                    className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white bg-[#F8FAFC] text-[#154CB3] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]"
                  >
                    {activeTab === "signin" ? (
                      <Lock className="h-4 w-4" />
                    ) : (
                      <UserPlus className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                      AcadIQ Institutional Access
                    </h1>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      Sign in or register with your institutional credentials
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center rounded-full border border-[#FFBA09]/50 bg-[#FFBA09]/15 px-3 py-1 font-mono text-[11px] font-semibold text-[#011F7B] tabular-nums shadow-[0_6px_14px_rgba(1,31,123,0.06),inset_0_2px_4px_rgba(255,255,255,0.85)]">
                  Credentials Only
                </span>
              </div>

              {/* Sign In / Sign Up Tabs */}
              {!activeEmail && (
                <div
                  role="tablist"
                  aria-label="Authentication mode"
                  className="mt-5 grid grid-cols-2 gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/90 p-1.5"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "signin"}
                    onClick={() => handleTabSwitch("signin")}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                      activeTab === "signin"
                        ? "bg-[#011F7B] text-white shadow-[0_6px_14px_rgba(1,31,123,0.16),inset_0_2px_4px_rgba(255,255,255,0.2)]"
                        : "text-[#64748B] hover:text-[#011F7B] hover:bg-white/60"
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "signup"}
                    onClick={() => handleTabSwitch("signup")}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                      activeTab === "signup"
                        ? "bg-[#011F7B] text-white shadow-[0_6px_14px_rgba(1,31,123,0.16),inset_0_2px_4px_rgba(255,255,255,0.2)]"
                        : "text-[#64748B] hover:text-[#011F7B] hover:bg-white/60"
                    }`}
                  >
                    Sign Up
                  </button>
                </div>
              )}
            </div>

            <div className="p-6 sm:p-7 space-y-5">
              {!configured && (
                <div
                  role="status"
                  className="rounded-xl border border-[#E2E8F0] border-l-[3px] border-l-[#FFBA09] bg-white/70 backdrop-blur-sm pl-4 pr-3.5 py-3.5 text-xs text-[#0F172A] space-y-2.5 shadow-[0_4px_16px_rgba(1,31,123,0.04)]"
                >
                  <div className="flex items-center gap-2 font-semibold text-[#011F7B]">
                    <AlertCircle
                      className="h-4 w-4 shrink-0 text-[#011F7B]"
                      aria-hidden="true"
                    />
                    Supabase Auth Environment Not Configured
                  </div>
                  <p className="text-[#0F172A] leading-relaxed">
                    Set{" "}
                    <code className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] text-[#011F7B]">
                      NEXT_PUBLIC_SUPABASE_URL
                    </code>{" "}
                    and{" "}
                    <code className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 font-mono text-[11px] text-[#011F7B]">
                      NEXT_PUBLIC_SUPABASE_ANON_KEY
                    </code>{" "}
                    in{" "}
                    <code className="font-mono text-[11px] text-[#64748B]">
                      frontend/.env.local
                    </code>{" "}
                    to enable live authentication.
                  </p>
                  <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                    <Link
                      href="/dashboard"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-1 text-xs font-semibold text-[#154CB3] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)] transition-all hover:border-[#154CB3]/50 hover:text-[#011F7B]"
                    >
                      Open Overview Preview
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                    <span className="text-xs font-medium text-[#64748B]">
                      For offline UI testing only
                    </span>
                  </div>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-200 border-l-[3px] border-l-red-500 bg-red-50/90 pl-3.5 pr-3 py-3 text-xs font-medium text-red-700"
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
                  className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] border-l-[3px] border-l-[#154CB3] bg-white/75 backdrop-blur-sm pl-3.5 pr-3 py-3 text-xs font-medium text-[#011F7B]"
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
                  <div className="rounded-xl border border-[#E2E8F0] border-l-[3px] border-l-[#154CB3] bg-white/75 backdrop-blur-sm pl-4 pr-3.5 py-3.5 space-y-1.5 shadow-[0_4px_16px_rgba(1,31,123,0.04)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Active Institutional Session
                      </span>
                      {activeMe?.role && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#011F7B] shadow-[0_4px_10px_rgba(1,31,123,0.06),inset_0_1px_2px_rgba(255,255,255,0.8)]">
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
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.2)] transition-all hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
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
                        className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#154CB3]/30 bg-[#FFFFFF] px-4 py-2.5 text-xs font-semibold text-[#154CB3] shadow-[0_6px_14px_rgba(1,31,123,0.06),inset_0_2px_4px_rgba(255,255,255,0.85)] transition-all hover:border-[#154CB3] hover:bg-[#154CB3]/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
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
              ) : activeTab === "signin" ? (
                <form
                  onSubmit={handleSignInSubmit}
                  className="space-y-4"
                  aria-label="Sign In Form"
                >
                  <div>
                    <label
                      htmlFor="signin-identifier"
                      className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                    >
                      Email or Username
                    </label>
                    <input
                      id="signin-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      disabled={signInSubmitting}
                      placeholder="iqac.admin@university.edu or iqac_admin"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  {showInstitutionSlugForSignIn && (
                    <div>
                      <label
                        htmlFor="signin-institution-slug"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Institution Slug{" "}
                        <span className="font-normal normal-case text-[#64748B]">
                          (optional)
                        </span>
                      </label>
                      <input
                        id="signin-institution-slug"
                        type="text"
                        disabled={signInSubmitting}
                        placeholder="christ-university"
                        value={signInInstitutionSlug}
                        onChange={(e) =>
                          setSignInInstitutionSlug(e.target.value)
                        }
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 font-mono text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>
                  )}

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
                      placeholder="Enter your password"
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                      Access Mode
                    </span>
                    <div
                      role="group"
                      aria-label="Sign in access mode"
                      className="mt-1.5 grid grid-cols-2 gap-2.5"
                    >
                      <button
                        type="button"
                        aria-pressed={accessMode === "user"}
                        onClick={() => setAccessMode("user")}
                        className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                          accessMode === "user"
                            ? "border-[#154CB3]/40 bg-[#FFFFFF] text-[#011F7B] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]"
                            : "border-[#E2E8F0] bg-[#FFFFFF]/70 text-[#64748B] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
                        }`}
                      >
                        <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Normal User
                      </button>
                      <button
                        type="button"
                        aria-pressed={accessMode === "admin"}
                        onClick={() => setAccessMode("admin")}
                        className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                          accessMode === "admin"
                            ? "border-[#011F7B] bg-[#011F7B] text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)]"
                            : "border-[#E2E8F0] bg-[#FFFFFF]/70 text-[#64748B] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
                        }`}
                      >
                        <KeyRound
                          className={`h-3.5 w-3.5 ${accessMode === "admin" ? "text-[#FFBA09]" : ""}`}
                          aria-hidden="true"
                        />
                        Apex Admin
                      </button>
                    </div>
                  </div>

                  <TurnstileWidget
                    onTokenChange={setTurnstileToken}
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
              ) : (
                <form
                  onSubmit={handleSignUpSubmit}
                  className="space-y-4"
                  aria-label="Sign Up Form"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="signup-fullname"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Full Name
                      </label>
                      <input
                        id="signup-fullname"
                        type="text"
                        required
                        disabled={signUpSubmitting}
                        placeholder="Dr. Ananya Rao"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="signup-username"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Username
                      </label>
                      <input
                        id="signup-username"
                        type="text"
                        required
                        disabled={signUpSubmitting}
                        placeholder="ananya_iqac"
                        value={signUpUsername}
                        onChange={(e) => setSignUpUsername(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 font-mono text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="signup-email"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Institutional Email
                      </label>
                      <input
                        id="signup-email"
                        type="email"
                        autoComplete="email"
                        required
                        disabled={signUpSubmitting}
                        placeholder="ananya.rao@university.edu"
                        value={signUpEmail}
                        onChange={(e) => setSignUpEmail(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="signup-institution-slug"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Institution Slug
                      </label>
                      <input
                        id="signup-institution-slug"
                        type="text"
                        required
                        disabled={signUpSubmitting}
                        placeholder="christ-university"
                        value={signUpInstitutionSlug}
                        onChange={(e) =>
                          setSignUpInstitutionSlug(e.target.value)
                        }
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 font-mono text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="signup-password"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Password
                      </label>
                      <input
                        id="signup-password"
                        type="password"
                        autoComplete="new-password"
                        required
                        disabled={signUpSubmitting}
                        placeholder="Minimum 8 characters"
                        value={signUpPassword}
                        onChange={(e) => setSignUpPassword(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="signup-confirm-password"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                      >
                        Confirm Password
                      </label>
                      <input
                        id="signup-confirm-password"
                        type="password"
                        autoComplete="new-password"
                        required
                        disabled={signUpSubmitting}
                        placeholder="Re-enter password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                      Account Type
                    </span>
                    <div
                      role="group"
                      aria-label="Account type"
                      className="mt-1.5 grid grid-cols-2 gap-2.5"
                    >
                      <button
                        type="button"
                        aria-pressed={accountType === "user"}
                        onClick={() => setAccountType("user")}
                        className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                          accountType === "user"
                            ? "border-[#154CB3]/40 bg-[#FFFFFF] text-[#011F7B] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]"
                            : "border-[#E2E8F0] bg-[#FFFFFF]/70 text-[#64748B] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
                        }`}
                      >
                        <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Standard User
                      </button>
                      <button
                        type="button"
                        aria-pressed={accountType === "admin"}
                        onClick={() => setAccountType("admin")}
                        className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] ${
                          accountType === "admin"
                            ? "border-[#011F7B] bg-[#011F7B] text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)]"
                            : "border-[#E2E8F0] bg-[#FFFFFF]/70 text-[#64748B] hover:border-[#154CB3]/40 hover:text-[#011F7B]"
                        }`}
                      >
                        <KeyRound
                          className={`h-3.5 w-3.5 ${accountType === "admin" ? "text-[#FFBA09]" : ""}`}
                          aria-hidden="true"
                        />
                        Apex Admin
                      </button>
                    </div>
                  </div>

                  {accountType === "admin" && (
                    <div>
                      <label
                        htmlFor="signup-admin-code"
                        className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#011F7B]"
                      >
                        Admin Authorization Code
                      </label>
                      <input
                        id="signup-admin-code"
                        type="password"
                        required
                        disabled={signUpSubmitting}
                        placeholder="Enter institution Apex Admin authorization code"
                        value={adminCode}
                        onChange={(e) => setAdminCode(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#154CB3]/40 bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 transition-colors focus:border-[#011F7B] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                    </div>
                  )}

                  <TurnstileWidget
                    onTokenChange={setTurnstileToken}
                    resetKey={turnstileResetKey}
                  />

                  <button
                    type="submit"
                    disabled={signUpSubmitting}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-3 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)] transition-all hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                  >
                    {signUpSubmitting
                      ? "Creating Account..."
                      : "Create Institutional Account"}
                    <ArrowRight
                      className="h-4 w-4 text-[#FFBA09]"
                      aria-hidden="true"
                    />
                  </button>
                </form>
              )}

              <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link
                  href="/dashboard"
                  className="font-semibold text-[#154CB3] hover:text-[#011F7B] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] rounded"
                >
                  Open Overview Preview{" "}
                  <span className="font-normal text-[#64748B]">
                    (offline UI testing)
                  </span>
                </Link>
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                  <ShieldCheck
                    className="h-3.5 w-3.5 text-[#154CB3]"
                    aria-hidden="true"
                  />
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

export default AuthPortalView;
