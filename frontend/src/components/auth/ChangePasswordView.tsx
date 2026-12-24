"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { TurnstileWidget } from "@/components/auth/TurnstileWidget";
import { hydrateControlStateFromApi } from "@/lib/admin/controlStore";
import {
  changePasswordModule1,
  isUsingMockBackend,
  signInModule1,
  signOutModule1,
} from "@/lib/api/module1";
import { getRoleHomePath, type Module1Role } from "@/lib/session/useRequireSession";
import { getSupabaseClient } from "@/lib/supabase/client";

export interface ChangePasswordViewProps {
  accessToken: string;
  email: string;
  username?: string | null;
  tempPassword?: string | null;
  onSuccess?: () => void;
  onFallbackToSignIn?: (message: string) => void;
  onSignedOut?: () => void;
}

const COMMON_PASSWORDS = new Set([
  "password",
  "password123",
  "password1234",
  "123456789012",
  "1234567890123",
  "qwerty123456",
  "qwertyuiop12",
  "admin1234567",
  "administrator",
  "welcome12345",
  "letmein12345",
  "changeme1234",
  "iloveyou1234",
  "acadiq123456",
  "christ123456",
  "university12",
]);

const REASON_LABELS: Record<string, string> = {
  min_length_12: "Password must be at least 12 characters long.",
  max_length_128: "Password must be 128 characters or fewer.",
  invalid_control_chars: "Password cannot contain control characters.",
  contains_email_local_part:
    "Password must not contain your email address or local part.",
  contains_username: "Password must not contain your username.",
  common_password:
    "Password is too common. Choose a less predictable passphrase.",
  must_differ_from_current:
    "New password must differ from your temporary password.",
};

function formatReason(code: string): string {
  return REASON_LABELS[code] ?? code;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

interface PolicyChecklist {
  minLengthAndValidChars: boolean;
  notCommonPassword: boolean;
  noEmailOrUsername: boolean;
  differsFromTemp: boolean | null;
  passwordsMatch: boolean;
}

function evaluatePasswordPolicy(
  newPassword: string,
  confirmPassword: string,
  email: string,
  username?: string | null,
  tempPassword?: string | null,
): PolicyChecklist {
  const minLengthAndValidChars =
    newPassword.length >= 12 &&
    newPassword.length <= 128 &&
    !hasControlChars(newPassword);

  const normalized = newPassword.trim().toLowerCase();
  const notCommonPassword =
    newPassword.length > 0 && !COMMON_PASSWORDS.has(normalized);

  const emailLocal = email.split("@")[0]?.trim().toLowerCase() ?? "";
  const normalizedUsername = username?.trim().toLowerCase() ?? "";
  const lowerPwd = newPassword.toLowerCase();

  const containsEmailPart =
    emailLocal.length >= 2 && lowerPwd.includes(emailLocal);
  const containsUsername =
    normalizedUsername.length >= 2 && lowerPwd.includes(normalizedUsername);

  const noEmailOrUsername =
    newPassword.length > 0 && !containsEmailPart && !containsUsername;

  const differsFromTemp =
    tempPassword && tempPassword.length > 0
      ? newPassword.length > 0 && newPassword !== tempPassword
      : null;

  const passwordsMatch =
    newPassword.length > 0 && newPassword === confirmPassword;

  return {
    minLengthAndValidChars,
    notCommonPassword,
    noEmailOrUsername,
    differsFromTemp,
    passwordsMatch,
  };
}

type StrengthLevel = "Weak" | "Fair" | "Good" | "Strong";

function evaluateStrength(
  password: string,
  checklist: PolicyChecklist,
): { level: StrengthLevel; segments: number; barColor: string; textColor: string } {
  if (!password) {
    return {
      level: "Weak",
      segments: 0,
      barColor: "bg-[#E2E8F0]",
      textColor: "text-[#64748B]",
    };
  }

  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  if (
    !checklist.minLengthAndValidChars ||
    !checklist.notCommonPassword ||
    !checklist.noEmailOrUsername ||
    checklist.differsFromTemp === false
  ) {
    return {
      level: "Weak",
      segments: 1,
      barColor: "bg-red-600",
      textColor: "text-red-700",
    };
  }

  if (score >= 5) {
    return {
      level: "Strong",
      segments: 4,
      barColor: "bg-emerald-600",
      textColor: "text-emerald-700",
    };
  }
  if (score >= 3) {
    return {
      level: "Good",
      segments: 3,
      barColor: "bg-[#154CB3]",
      textColor: "text-[#011F7B]",
    };
  }
  return {
    level: "Fair",
    segments: 2,
    barColor: "bg-[#FFBA09]",
    textColor: "text-[#0F172A]",
  };
}

export function ChangePasswordView({
  accessToken,
  email,
  username = null,
  tempPassword = null,
  onSuccess,
  onFallbackToSignIn,
  onSignedOut,
}: ChangePasswordViewProps) {
  const router = useRouter();
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const alertRef = useRef<HTMLDivElement | null>(null);

  const checklist = useMemo(
    () =>
      evaluatePasswordPolicy(
        newPassword,
        confirmPassword,
        email,
        username,
        tempPassword,
      ),
    [newPassword, confirmPassword, email, username, tempPassword],
  );

  const strength = useMemo(
    () => evaluateStrength(newPassword, checklist),
    [newPassword, checklist],
  );

  useEffect(() => {
    if (errorMessage || reasons.length > 0) {
      alertRef.current?.focus();
    }
  }, [errorMessage, reasons]);

  const handleSignOut = async () => {
    await signOutModule1();
    if (onSignedOut) {
      onSignedOut();
    } else {
      router.replace("/login");
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    setReasons([]);
    setStatusMessage(null);

    if (!newPassword || !confirmPassword) {
      setErrorMessage("Enter and confirm your new password.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMessage("New password and confirmation do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const result = await changePasswordModule1(accessToken, newPassword);

      if (!result.ok) {
        if (result.errorCode === "weak_password" || result.status === 400) {
          const returnedReasons = result.reasons ?? [];
          setReasons(returnedReasons);
          setErrorMessage(
            returnedReasons.length > 0
              ? "Your password does not meet AcadIQ security requirements:"
              : (result.error ?? "Password does not meet policy requirements."),
          );
          return;
        }

        if (
          result.status === 401 ||
          result.errorCode === "temp_password_expired" ||
          result.errorCode === "account_inactive"
        ) {
          await signOutModule1();
          const msg =
            result.errorCode === "temp_password_expired"
              ? "Your temporary password has expired. Ask your administrator to resend the invite."
              : result.errorCode === "account_inactive"
                ? "Your access is disabled. Contact your administrator."
                : "Your session expired. Please sign in again.";
          if (onFallbackToSignIn) {
            onFallbackToSignIn(msg);
          } else {
            router.replace("/login");
          }
          return;
        }

        setErrorMessage(
          result.error ?? "Unable to update your password. Please try again.",
        );
        return;
      }

      // 204 No Content: clear local session and perform automatic re-login with the new password.
      await signOutModule1();

      const relogin = await signInModule1({
        identifier: email,
        password: newPassword,
        turnstileToken,
      });

      if (relogin.ok && relogin.data) {
        if (!isUsingMockBackend()) {
          const client = getSupabaseClient();
          if (client) {
            await client.auth.setSession({
              access_token: relogin.data.access_token,
              refresh_token: relogin.data.refresh_token,
            });
          }
          await hydrateControlStateFromApi(relogin.data.access_token);
        }
        setNewPassword("");
        setConfirmPassword("");
        if (onSuccess) {
          onSuccess();
        } else {
          const role = (relogin.data.user.role as Module1Role) ?? "viewer";
          router.push(getRoleHomePath(role));
          router.refresh();
        }
        return;
      }

      setNewPassword("");
      setConfirmPassword("");
      setTurnstileResetKey((prev) => prev + 1);
      const fallbackMessage = "Password updated, please sign in";
      if (onFallbackToSignIn) {
        onFallbackToSignIn(fallbackMessage);
      } else {
        setStatusMessage(fallbackMessage);
        router.replace("/login?notice=password_updated");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Unable to update your password right now. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A] antialiased overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 left-1/2 h-[420px] w-[680px] -translate-x-1/2 rounded-full bg-[#154CB3]/[0.05] blur-3xl" />
        <div className="absolute bottom-0 right-1/4 h-[320px] w-[420px] rounded-full bg-[#FFBA09]/[0.06] blur-3xl" />
      </div>

      {/* Minimal Header: Brand + Sign Out Only */}
      <header className="sticky top-0 z-20 bg-[#011F7B]/95 backdrop-blur-md text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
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
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center px-4 sm:px-6 py-12">
        <div className="w-full max-w-lg">
          <div className="rounded-2xl bg-white/90 backdrop-blur-md border border-[#E2E8F0] shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden">
            <div
              className="h-[3px] w-full bg-gradient-to-r from-[#011F7B] via-[#154CB3] to-[#FFBA09]"
              aria-hidden="true"
            />

            <div className="px-6 sm:px-7 pt-6 pb-5 border-b border-[#E2E8F0]">
              <div className="flex items-start gap-3">
                <span
                  aria-hidden="true"
                  className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-[#154CB3]"
                >
                  <KeyRound className="h-4 w-4" />
                </span>
                <div>
                  <h1 className="text-lg font-bold tracking-tight text-[#0F172A]">
                    Set your new password
                  </h1>
                  <p className="text-xs text-[#64748B] mt-1">
                    Signed in as{" "}
                    <span className="font-semibold text-[#0F172A]">{email}</span>
                    . Replace your temporary password to continue to AcadIQ.
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 sm:p-7 space-y-5">
              {(errorMessage || reasons.length > 0) && (
                <div
                  ref={alertRef}
                  tabIndex={-1}
                  role="alert"
                  aria-live="polite"
                  className="rounded-xl border border-red-200 border-l-[3px] border-l-red-600 bg-red-50/95 pl-3.5 pr-3 py-3 text-xs text-red-800 space-y-1.5 focus:outline-none"
                >
                  <div className="flex items-start gap-2 font-semibold">
                    <ShieldAlert
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{errorMessage}</span>
                  </div>
                  {reasons.length > 0 && (
                    <ul className="list-disc pl-6 space-y-0.5 font-medium">
                      {reasons.map((code) => (
                        <li key={code} data-reason={code}>
                          {formatReason(code)}
                        </li>
                      ))}
                    </ul>
                  )}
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

              <form
                onSubmit={handleSubmit}
                className="space-y-4"
                aria-label="Change Password Form"
              >
                <div>
                  <label
                    htmlFor="new-password"
                    className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                  >
                    New Password
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="new-password"
                      type={showNewPassword ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      disabled={submitting}
                      placeholder="Minimum 12 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] pl-3.5 pr-11 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((prev) => !prev)}
                      aria-label={
                        showNewPassword
                          ? "Hide new password"
                          : "Show new password"
                      }
                      aria-pressed={showNewPassword}
                      className="absolute inset-y-0 right-1.5 my-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:text-[#011F7B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      {showNewPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Strength Meter */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#64748B]">
                      Password strength
                    </span>
                    <span
                      aria-label={`Password strength: ${strength.level}`}
                      className={`font-semibold ${strength.textColor}`}
                    >
                      {strength.level}
                    </span>
                  </div>
                  <div
                    aria-hidden="true"
                    className="grid grid-cols-4 gap-1.5 h-1.5"
                  >
                    {[1, 2, 3, 4].map((index) => (
                      <span
                        key={index}
                        className={`rounded-full transition-colors ${
                          index <= strength.segments
                            ? strength.barColor
                            : "bg-[#E2E8F0]"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="confirm-password"
                    className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                  >
                    Confirm Password
                  </label>
                  <div className="relative mt-1.5">
                    <input
                      id="confirm-password"
                      type={showConfirmPassword ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      disabled={submitting}
                      placeholder="Re-enter your new password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] pl-3.5 pr-11 py-2.5 text-sm text-[#0F172A] placeholder:text-[#64748B]/75 disabled:bg-[#F8FAFC] disabled:text-[#64748B] transition-colors focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={
                        showConfirmPassword
                          ? "Hide confirm password"
                          : "Show confirm password"
                      }
                      aria-pressed={showConfirmPassword}
                      className="absolute inset-y-0 right-1.5 my-auto inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:text-[#011F7B] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Live Policy Checklist */}
                <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                    Password requirements
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    <ChecklistRow
                      passed={checklist.minLengthAndValidChars}
                      label="At least 12 characters (up to 128, no control characters)"
                    />
                    <ChecklistRow
                      passed={checklist.notCommonPassword}
                      label="Not a commonly used password"
                    />
                    <ChecklistRow
                      passed={checklist.noEmailOrUsername}
                      label="Doesn't contain your email or username"
                    />
                    <ChecklistRow
                      passed={checklist.differsFromTemp}
                      label="Differs from your temporary password"
                    />
                    <ChecklistRow
                      passed={checklist.passwordsMatch}
                      label="Passwords match"
                    />
                  </ul>
                </div>

                <TurnstileWidget
                  onTokenChange={setTurnstileToken}
                  resetKey={turnstileResetKey}
                />

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-3 text-sm font-semibold text-white shadow-[0_6px_14px_rgba(1,31,123,0.18),inset_0_2px_4px_rgba(255,255,255,0.22)] transition-all hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFBA09]"
                >
                  {submitting ? "Updating password..." : "Update password"}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function ChecklistRow({
  passed,
  label,
}: {
  passed: boolean | null;
  label: string;
}) {
  return (
    <li className="flex items-center gap-2">
      {passed === true ? (
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-emerald-600"
          aria-hidden="true"
        />
      ) : passed === false ? (
        <XCircle
          className="h-4 w-4 shrink-0 text-[#64748B]"
          aria-hidden="true"
        />
      ) : (
        <CheckCircle2
          className="h-4 w-4 shrink-0 text-[#64748B]"
          aria-hidden="true"
        />
      )}
      <span
        className={
          passed === true ? "font-medium text-[#0F172A]" : "text-[#64748B]"
        }
      >
        {label}
      </span>
    </li>
  );
}

export default ChangePasswordView;
