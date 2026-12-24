"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { ChangePasswordView } from "@/components/auth/ChangePasswordView";
import { TurnstileWidget } from "@/components/auth/TurnstileWidget";
import { hydrateControlStateFromApi } from "@/lib/admin/controlStore";
import { type AuthMeResponse } from "@/lib/api/auth";
import {
  getMeModule1,
  isUsingMockBackend,
  signInModule1,
  signOutModule1,
} from "@/lib/api/module1";
import { getApiBaseUrl } from "@/lib/api/overview";
import { getMockSession } from "@/lib/mock/module1MockServer";
import { getDisplayReference } from "@/lib/api/request";
import {
  getRoleHomePath,
  resolvePostLoginPath,
  type Module1Role,
} from "@/lib/session/sessionRedirect";
import { resolveModule1Role } from "@/lib/session/useRequireSession";
import {
  getSupabaseAccessToken,
  getSupabaseClient,
  useSupabaseAuthStatus,
} from "@/lib/supabase/client";

export type LoginUiState =
  | "idle"
  | "submitting"
  | "invalid_credentials"
  | "too_many_attempts"
  | "temp_password_expired"
  | "account_inactive"
  | "human_verification_failed"
  | "network_error";

interface PendingPasswordChangeState {
  accessToken: string;
  email: string;
  username: string | null;
  tempPassword: string | null;
}

const ERROR_MESSAGES: Record<
  Exclude<LoginUiState, "idle" | "submitting" | "too_many_attempts">,
  string
> = {
  invalid_credentials: "Email or password is incorrect",
  temp_password_expired:
    "Your temporary password has expired. Ask your administrator to resend the invite.",
  account_inactive:
    "Your access is disabled. Contact your administrator.",
  human_verification_failed:
    "Human verification failed. Please complete the verification check and try again.",
  network_error:
    "Unable to reach the authentication server. Check your connection and try again.",
};

function readNextPath(): string | null {
  return new URLSearchParams(window.location.search).get("next");
}

function formatLockoutCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  if (clamped >= 60) {
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return `${mins}m ${String(secs).padStart(2, "0")}s`;
  }
  return `${clamped}s`;
}

export function AuthPortalView() {
  const router = useRouter();
  const {
    loading: authLoading,
    email: activeEmail,
    signOut,
  } = useSupabaseAuthStatus();

  const [uiState, setUiState] = useState<LoginUiState>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorReference, setErrorReference] = useState<string | undefined>();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [countdownSeconds, setCountdownSeconds] = useState<number>(0);

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  const [activeMe, setActiveMe] = useState<AuthMeResponse | null>(null);
  const [pendingPasswordChange, setPendingPasswordChange] =
    useState<PendingPasswordChangeState | null>(null);

  const alertRef = useRef<HTMLDivElement | null>(null);

  // Surface redirect reason / notice query params without needing a Suspense boundary.
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const reason = params.get("reason");
    const notice = params.get("notice");

    queueMicrotask(() => {
      if (reason === "temp_password_expired") {
        setUiState("temp_password_expired");
        setErrorMessage(ERROR_MESSAGES.temp_password_expired);
      } else if (reason === "account_inactive") {
        setUiState("account_inactive");
        setErrorMessage(ERROR_MESSAGES.account_inactive);
      } else if (notice === "password_updated") {
        setStatusMessage("Password updated, please sign in");
      } else if (reason === "session_ended") {
        setStatusMessage(
          "Your session ended. Sign in again to carry on. Your unsaved work is kept in this tab.",
        );
      }
    });

    // Next keeps this page alive after sign-in. Start clean the next time.
    return () => {
      setPassword("");
      setShowPassword(false);
      setPendingPasswordChange(null);
      setActiveMe(null);
      setErrorMessage(null);
      setStatusMessage(null);
      setUiState((prev) => (prev === "too_many_attempts" ? prev : "idle"));
    };
  }, []);

  // Live 1-second countdown during too_many_attempts lockout.
  useEffect(() => {
    if (uiState !== "too_many_attempts" || countdownSeconds <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      setCountdownSeconds((prev) => {
        if (prev <= 1) {
          setUiState("idle");
          setErrorMessage(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [uiState, countdownSeconds]);

  // Verify existing session against /api/v1/auth/me (real backend or mock).
  useEffect(() => {
    if (pendingPasswordChange) {
      return;
    }

    if (isUsingMockBackend()) {
      const mockSession = getMockSession();
      if (!mockSession?.token) return;
      let cancelled = false;
      void (async () => {
        const res = await getMeModule1(mockSession.token);
        if (cancelled) return;
        if (!res.ok || !res.data) {
          await signOutModule1();
          setActiveMe(null);
          return;
        }
        if (res.data.must_change_password) {
          setPendingPasswordChange({
            accessToken: mockSession.token,
            email: res.data.email,
            username: res.data.username ?? null,
            tempPassword: null,
          });
          return;
        }
        setActiveMe(res.data);
      })();
      return () => {
        cancelled = true;
      };
    }

    if (!activeEmail || !getApiBaseUrl()) {
      return;
    }

    let cancelled = false;
    void (async () => {
      const token = await getSupabaseAccessToken();
      if (!token || cancelled) {
        return;
      }
      const res = await getMeModule1(token);
      if (cancelled) {
        return;
      }

      if (res.errorCode === "password_change_required") {
        setPendingPasswordChange({
          accessToken: token,
          email: activeEmail,
          username: null,
          tempPassword: null,
        });
        return;
      }

      if (!res.ok || !res.data) {
        if (
          res.status === 401 ||
          res.errorCode === "account_inactive" ||
          res.errorCode === "temp_password_expired"
        ) {
          await signOut();
          if (cancelled) {
            return;
          }
          setActiveMe(null);
          if (res.errorCode === "account_inactive") {
            setUiState("account_inactive");
            setErrorMessage(ERROR_MESSAGES.account_inactive);
          } else if (res.errorCode === "temp_password_expired") {
            setUiState("temp_password_expired");
            setErrorMessage(ERROR_MESSAGES.temp_password_expired);
          }
        }
        return;
      }

      if (res.data.must_change_password) {
        setPendingPasswordChange({
          accessToken: token,
          email: res.data.email,
          username: res.data.username ?? null,
          tempPassword: null,
        });
        return;
      }

      setActiveMe(res.data);
    })();

    return () => {
      cancelled = true;
    };
  }, [activeEmail, pendingPasswordChange, signOut]);

  useEffect(() => {
    if (errorMessage) {
      alertRef.current?.focus();
    }
  }, [errorMessage]);

  const handleSignInSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (uiState === "too_many_attempts" && countdownSeconds > 0) {
      return;
    }

    setErrorMessage(null);
    setErrorReference(undefined);
    setStatusMessage(null);

    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier || !password) {
      setUiState("invalid_credentials");
      setErrorMessage("Enter your email or username and password.");
      return;
    }

    setUiState("submitting");

    const res = await signInModule1({
      identifier: trimmedIdentifier,
      password,
      turnstileToken,
    });

    if (!res.ok || !res.data) {
      setTurnstileResetKey((prev) => prev + 1);

      const code = res.errorCode;
      if (res.status === 429 || code === "too_many_attempts") {
        const waitSeconds =
          res.retryAfterSeconds && res.retryAfterSeconds > 0
            ? res.retryAfterSeconds
            : 60;
        setCountdownSeconds(waitSeconds);
        setUiState("too_many_attempts");
        setErrorMessage(
          `Too many failed login attempts. Try again in ${formatLockoutCountdown(waitSeconds)}.`,
        );
        return;
      }

      if (code === "temp_password_expired") {
        setUiState("temp_password_expired");
        setErrorMessage(ERROR_MESSAGES.temp_password_expired);
        return;
      }

      if (code === "account_inactive") {
        setUiState("account_inactive");
        setErrorMessage(ERROR_MESSAGES.account_inactive);
        return;
      }

      if (code === "human_verification_failed") {
        setUiState("human_verification_failed");
        setErrorMessage(ERROR_MESSAGES.human_verification_failed);
        return;
      }

      if (res.status === 401 || code === "invalid_credentials") {
        setUiState("invalid_credentials");
        setErrorMessage(ERROR_MESSAGES.invalid_credentials);
        return;
      }

      setUiState("network_error");
      setErrorReference(getDisplayReference(res));
      setErrorMessage(res.error || ERROR_MESSAGES.network_error);
      return;
    }

    const loginData = res.data;
    if (!isUsingMockBackend()) {
      const client = getSupabaseClient();
      if (client) {
        await client.auth.setSession({
          access_token: loginData.access_token,
          refresh_token: loginData.refresh_token,
        });
      }
    }

    if (loginData.must_change_password) {
      const capturedTempPassword = password;
      setPassword("");
      setUiState("idle");
      setPendingPasswordChange({
        accessToken: loginData.access_token,
        email: loginData.user.email || trimmedIdentifier,
        username: null,
        tempPassword: capturedTempPassword,
      });
      return;
    }

    setPassword("");
    setUiState("idle");
    if (!isUsingMockBackend()) {
      void hydrateControlStateFromApi(loginData.access_token);
    }
    const role = (loginData.user.role as Module1Role) ?? "viewer";
    router.push(resolvePostLoginPath(role, readNextPath()));
    router.refresh();
  };

  const handleSignOut = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setUiState("idle");
    await signOutModule1();
    setActiveMe(null);
    setPendingPasswordChange(null);
    setStatusMessage("Signed out of institutional session.");
  };

  const returnToSignIn = (message: string) => {
    setPendingPasswordChange(null);
    setActiveMe(null);
    setPassword("");
    setUiState("idle");
    setErrorMessage(null);
    setStatusMessage(message);
    setTurnstileResetKey((prev) => prev + 1);
  };

  const isLockedOut = uiState === "too_many_attempts" && countdownSeconds > 0;
  const isSubmitting = uiState === "submitting";
  const displayedError = isLockedOut
    ? `Too many failed login attempts. Try again in ${formatLockoutCountdown(countdownSeconds)}.`
    : errorMessage;

  return (
    <>
    <div
      inert={pendingPasswordChange !== null}
      className="relative min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A] antialiased overflow-x-hidden"
    >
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
            Invitation-Only Institutional Access
          </span>
        </div>
      </header>

      {/* Main Auth Surface */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-md space-y-6">
          <div className="rounded-2xl bg-white/90 backdrop-blur-md border border-[#E2E8F0] shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden">
            <div
              className="h-[3px] w-full bg-gradient-to-r from-[#011F7B] via-[#154CB3] to-[#FFBA09]"
              aria-hidden="true"
            />

            {/* Card Header */}
            <div className="px-6 sm:px-7 pt-6 pb-5 border-b border-[#E2E8F0]">
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[#154CB3]"
                >
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                    Sign in to AcadIQ
                  </h1>
                  <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                    Access is by invitation. Your administrator will email you a
                    temporary password.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 sm:p-7 space-y-5">
              {displayedError && (
                <div
                  ref={alertRef}
                  tabIndex={-1}
                  role="alert"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-xl border border-red-200 border-l-[3px] border-l-red-600 bg-red-50/95 pl-3.5 pr-3 py-3 text-xs font-medium text-red-800 focus:outline-none"
                >
                  <ShieldAlert
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    {displayedError}
                    {errorReference && (
                      <span className="mt-0.5 block font-mono text-[11px] opacity-80">
                        Reference: {errorReference}
                      </span>
                    )}
                  </span>
                </div>
              )}

              {statusMessage && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-xl border border-[#E2E8F0] border-l-[3px] border-l-[#154CB3] bg-[#F8FAFC] pl-3.5 pr-3 py-3 text-xs font-medium text-[#011F7B]"
                >
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#154CB3]"
                    aria-hidden="true"
                  />
                  <span>{statusMessage}</span>
                </div>
              )}

              {!authLoading && activeEmail && !pendingPasswordChange ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-[#E2E8F0] border-l-[3px] border-l-[#154CB3] bg-[#F8FAFC] pl-4 pr-3.5 py-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                        Active Institutional Session
                      </span>
                      {activeMe?.role && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#154CB3]/25 bg-[#154CB3]/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#011F7B]">
                          <UserCheck className="h-3 w-3" aria-hidden="true" />
                          {activeMe.is_admin ? "Admin" : activeMe.role}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-[#011F7B] break-all">
                      {activeEmail}
                    </div>
                    {activeMe?.institution_name && (
                      <div className="text-xs text-[#64748B]">
                        {activeMe.institution_name}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-2.5">
                    <Link
                      href={
                        activeMe && !activeMe.is_admin
                          ? getRoleHomePath(resolveModule1Role(activeMe))
                          : "/dashboard"
                      }
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)] transition-all hover:bg-[#154CB3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                    >
                      Continue to Dashboard
                      <ArrowRight
                        className="h-4 w-4 text-[#FFBA09]"
                        aria-hidden="true"
                      />
                    </Link>

                    {activeMe?.is_admin && (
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
                      Email or Username
                    </label>
                    <input
                      id="signin-email"
                      type="text"
                      autoComplete="username"
                      required
                      disabled={isSubmitting || isLockedOut}
                      placeholder="iqac.admin@university.edu or iqac_admin"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="signin-password"
                      className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                    >
                      Password
                    </label>
                    <div className="relative mt-1.5">
                      <input
                        id="signin-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        required
                        disabled={isSubmitting || isLockedOut}
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] pl-3.5 pr-11 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                        aria-pressed={showPassword}
                        className="absolute inset-y-0 right-1.5 my-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:text-[#011F7B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  {!pendingPasswordChange && (
                    <TurnstileWidget
                      onTokenChange={setTurnstileToken}
                      resetKey={turnstileResetKey}
                    />
                  )}

                  <div className="text-xs">
                    <Link
                      href="/auth/forgot-password"
                      className="font-medium text-[#154CB3] hover:text-[#011F7B] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3] rounded"
                    >
                      Forgot password?
                    </Link>
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting || isLockedOut}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-3 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)] transition-all hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                  >
                    {isSubmitting
                      ? "Signing in..."
                      : isLockedOut
                        ? `Locked (${formatLockoutCountdown(countdownSeconds)})`
                        : "Sign In"}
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
    {pendingPasswordChange && (
      <ChangePasswordView
        accessToken={pendingPasswordChange.accessToken}
        email={pendingPasswordChange.email}
        username={pendingPasswordChange.username}
        tempPassword={pendingPasswordChange.tempPassword}
        onSuccess={(role) => {
          router.push(resolvePostLoginPath(role, readNextPath()));
          router.refresh();
        }}
        onFallbackToSignIn={returnToSignIn}
        onSignedOut={() =>
          returnToSignIn("Signed out of institutional session.")
        }
      />
    )}
    </>
  );
}

export default AuthPortalView;
