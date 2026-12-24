"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, KeyRound } from "lucide-react";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { FormField } from "@/components/ui/FormField";
import { resetPasswordWithToken } from "@/lib/api/module1";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";
import { formatPasswordReason } from "@/lib/passwordReasons";

export default function ResetPasswordPage() {
  const router = useRouter();
  /** The token is only ever held here. `undefined` means not read yet, `null` no usable link. */
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<RequestFailure | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    const readToken = () => {
      if (cancelled) return;
      const { hash, pathname, search } = window.location;
      const found = new URLSearchParams(hash.slice(1)).get("token")?.trim();
      // Clearing the address must not clear a token that was already read.
      setToken((prev) => found || prev || null);
      // Keep the token out of the address bar, history and screenshots.
      if (hash) window.history.replaceState(null, "", `${pathname}${search}`);
    };
    queueMicrotask(readToken);
    // Opening a newer link in the same tab changes only the part after #.
    window.addEventListener("hashchange", readToken);
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", readToken);
      setToken(undefined);
      setNewPassword("");
      setConfirmPassword("");
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setReasons([]);
    if (!token) return;
    if (newPassword.length < 12) {
      setError({ message: "Password must be at least 12 characters long." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setError({ message: "Passwords do not match." });
      return;
    }
    setSubmitting(true);
    const res = await resetPasswordWithToken(token, newPassword);
    setSubmitting(false);
    if (res.ok) {
      router.replace("/login?notice=password_updated");
    } else if (res.errorCode === "invalid_reset_token") {
      setToken(null);
    } else {
      setReasons(res.reasons ?? []);
      setError(toRequestFailure(res, "Unable to reset password."));
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="bg-[#011F7B] text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <Link href="/login" className="text-sm font-bold tracking-tight">
            AcadIQ <span className="text-[#FFBA09]">· Set New Password</span>
          </Link>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white/90 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Sign In
          </Link>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-md rounded-2xl bg-white border border-[#E2E8F0] shadow-[0_8px_28px_rgba(1,31,123,0.06)] overflow-hidden">
          <div className="h-[3px] w-full bg-gradient-to-r from-[#011F7B] via-[#154CB3] to-[#FFBA09]" />
          <div className="p-6 sm:p-7 space-y-5">
            <div>
              <h1 className="text-lg font-bold text-[#0F172A]">
                Set a new password
              </h1>
              <p className="text-xs text-[#64748B] mt-1">
                Choose a new password of at least 12 characters.
              </p>
            </div>

            {error && <AlertMessage tone="error" {...error} />}
            {reasons.length > 0 && (
              <ul
                aria-label="What to change"
                className="list-disc space-y-0.5 pl-5 text-xs font-medium text-red-800"
              >
                {reasons.map((code) => (
                  <li key={code}>{formatPasswordReason(code)}</li>
                ))}
              </ul>
            )}
            {token === null && (
              <AlertMessage
                tone="error"
                message="This reset link is not valid or has expired. Ask for a new one."
              />
            )}

            {token !== null ? (
              <form onSubmit={handleSubmit} className="space-y-4">
                <FormField
                  id="reset-new-password"
                  label="New Password (12+ chars)"
                  required
                >
                  <input
                    id="reset-new-password"
                    type="password"
                    autoComplete="new-password"
                    disabled={submitting}
                    required
                    minLength={12}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm text-[#0F172A]"
                  />
                </FormField>
                <FormField
                  id="reset-confirm-password"
                  label="Confirm New Password"
                  required
                >
                  <input
                    id="reset-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    disabled={submitting}
                    required
                    minLength={12}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm text-[#0F172A]"
                  />
                </FormField>
                <button
                  type="submit"
                  disabled={submitting || !token}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4 text-[#FFBA09]" aria-hidden="true" />
                  {submitting ? "Saving..." : "Save new password"}
                </button>
              </form>
            ) : (
              <Link
                href="/auth/forgot-password"
                className="inline-flex items-center justify-center w-full rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3]"
              >
                Ask for a new link
              </Link>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
