"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Mail } from "lucide-react";
import { TurnstileWidget } from "@/components/auth/TurnstileWidget";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { FormField } from "@/components/ui/FormField";
import { requestPasswordReset } from "@/lib/api/module1";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";

/** The same for every address, so nobody can use it to find out who has an account. */
const NEUTRAL_MESSAGE =
  "If an active account matches that email, a password reset link has been sent.";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [devResetToken, setDevResetToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<RequestFailure | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [status, setStatus] = useState<string | null>(null);

  // Next keeps this page alive after leaving it. Start clean the next time.
  useEffect(
    () => () => {
      setEmail("");
      setStatus(null);
      setError(null);
      setDevResetToken(null);
    },
    [],
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (!email.trim()) {
      setError({ message: "Enter your institutional email address." });
      return;
    }
    setSubmitting(true);
    try {
      const res = await requestPasswordReset(email.trim(), turnstileToken);
      if (!res.ok) {
        setError(toRequestFailure(res, "Unable to send a reset link."));
        return;
      }
      setStatus(NEUTRAL_MESSAGE);
      if (res.data?.devToken) {
        setDevResetToken(res.data.devToken);
      }
    } finally {
      // A verification token works once, so get a new one for the next try.
      setTurnstileResetKey((prev) => prev + 1);
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="bg-[#011F7B] text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <Link href="/login" className="text-sm font-bold tracking-tight">
            AcadIQ <span className="text-[#FFBA09]">· Reset Password</span>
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
                Forgot your password?
              </h1>
              <p className="text-xs text-[#64748B] mt-1">
                Enter your email and we will send you a link to set a new password.
              </p>
            </div>

            {error && <AlertMessage tone="error" {...error} />}
            {status && <AlertMessage tone="success" message={status} />}

              <form onSubmit={handleSubmit} className="space-y-4">
                <FormField id="forgot-email" label="Institutional Email" required>
                  <input
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@university.edu"
                    className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                  />
                </FormField>
                <TurnstileWidget
                  onTokenChange={setTurnstileToken}
                  resetKey={turnstileResetKey}
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                >
                  <Mail className="h-4 w-4 text-[#FFBA09]" aria-hidden="true" />
                  {submitting ? "Sending..." : "Send reset link"}
                </button>

                {devResetToken && (
                  <div className="pt-3 border-t border-[#E2E8F0]">
                    <Link
                      href={`/auth/reset-password#token=${encodeURIComponent(devResetToken)}`}
                      className="inline-flex items-center justify-center gap-2 w-full rounded-xl border border-[#011F7B] bg-white px-4 py-2.5 text-sm font-semibold text-[#011F7B] hover:bg-[#011F7B]/5"
                    >
                      Open Reset Password Page
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </div>
                )}
              </form>
          </div>
        </div>
      </main>
    </div>
  );
}
