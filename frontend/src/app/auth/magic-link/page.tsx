"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, KeyRound, Mail } from "lucide-react";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { FormField } from "@/components/ui/FormField";
import {
  isUsingMockBackend,
  requestMagicLink,
  verifyMagicLink,
} from "@/lib/api/module1";
import { getRoleHomePath, type Module1Role } from "@/lib/session/useRequireSession";

export default function MagicLinkPage() {
  const router = useRouter();
  const mockEnabled = isUsingMockBackend();
  const [email, setEmail] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [devPreviewToken, setDevPreviewToken] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const handleRequest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (!email.trim()) {
      setError("Enter your institutional email address.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await requestMagicLink(email.trim());
      if (!res.ok) {
        setError(res.error ?? "Unable to send one-time sign-in link.");
        return;
      }
      setStatus(
        "If that email is registered and active, a one-time sign-in link has been sent."
      );
      if (res.data?.dev_token_preview) {
        setDevPreviewToken(res.data.dev_token_preview);
        setTokenInput(res.data.dev_token_preview);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!tokenInput.trim()) {
      setError("Enter the one-time token from your email.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await verifyMagicLink(tokenInput.trim());
      if (!res.ok || !res.data) {
        setError(res.error ?? "This one-time link is invalid or expired.");
        return;
      }
      const role = (res.data.user.role as Module1Role) ?? "viewer";
      router.push(getRoleHomePath(role));
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="bg-[#011F7B] text-white border-b border-white/15 px-4 sm:px-6 py-3.5">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <Link href="/login" className="text-sm font-bold tracking-tight">
            AcadIQ <span className="text-[#FFBA09]">· One-Time Sign-In</span>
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
                One-time email link
              </h1>
              <p className="text-xs text-[#64748B] mt-1">
                {mockEnabled
                  ? "Proposed feature (mocked). Request a single-use link for your active institutional email."
                  : "One-time email sign-in is not enabled on this backend."}
              </p>
            </div>

            {error && <AlertMessage variant="error" message={error} />}
            {status && <AlertMessage variant="success" message={status} />}

            {mockEnabled ? (
              <>
                <form onSubmit={handleRequest} className="space-y-4">
                  <FormField
                    id="magic-email"
                    label="Institutional Email"
                    required
                  >
                    <input
                      id="magic-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="owner@collegea.edu"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
                    />
                  </FormField>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
                  >
                    <Mail className="h-4 w-4 text-[#FFBA09]" aria-hidden="true" />
                    Send one-time link
                  </button>
                </form>

                {devPreviewToken && (
                  <form
                    onSubmit={handleVerify}
                    className="pt-4 border-t border-[#E2E8F0] space-y-3"
                  >
                    <p className="text-xs text-[#64748B]">
                      Mock preview token generated for local testing:
                    </p>
                    <FormField
                      id="magic-token"
                      label="One-time Token"
                      required
                    >
                      <input
                        id="magic-token"
                        type="text"
                        required
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-mono text-[#0F172A]"
                      />
                    </FormField>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#011F7B] bg-white px-4 py-2.5 text-sm font-semibold text-[#011F7B] hover:bg-[#011F7B]/5"
                    >
                      <KeyRound className="h-4 w-4" aria-hidden="true" />
                      Verify &amp; Sign In
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </form>
                )}
              </>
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
