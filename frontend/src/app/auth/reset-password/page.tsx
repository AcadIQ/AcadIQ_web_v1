"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, KeyRound } from "lucide-react";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { FormField } from "@/components/ui/FormField";
import { isUsingMockBackend, resetPasswordWithToken } from "@/lib/api/module1";

export default function ResetPasswordPage() {
  const router = useRouter();
  const mockEnabled = isUsingMockBackend();
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    queueMicrotask(() => {
      const params = new URLSearchParams(window.location.search);
      const t = params.get("token");
      if (t) setToken(t);
    });
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token.trim()) {
      setError("Reset token is required.");
      return;
    }
    if (newPassword.length < 12) {
      setError("Password must be at least 12 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await resetPasswordWithToken(token.trim(), newPassword);
      if (!res.ok) {
        setError(res.error ?? "Unable to reset password.");
        return;
      }
      router.replace("/login?notice=password_updated");
    } finally {
      setSubmitting(false);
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
                {mockEnabled
                  ? "Enter a new password of at least 12 characters."
                  : "Password reset is not enabled on this backend."}
              </p>
            </div>

            {error && <AlertMessage tone="error" message={error} />}

            {mockEnabled ? (
              <form onSubmit={handleSubmit} className="space-y-4">
                <FormField id="reset-token" label="Reset Token" required>
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-mono text-[#0F172A]"
                  />
                </FormField>
                <FormField
                  id="reset-new-password"
                  label="New Password (12+ chars)"
                  required
                >
                  <input
                    id="reset-new-password"
                    type="password"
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
                    required
                    minLength={12}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm text-[#0F172A]"
                  />
                </FormField>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4 text-[#FFBA09]" aria-hidden="true" />
                  Save new password
                </button>
              </form>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center justify-center w-full rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3]"
              >
                Return to Sign In
              </Link>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
