"use client";

import { SomethingWentWrong } from "@/components/status/Failures";

/** Shown when a page fails to draw. The error itself is never put on screen. */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return <SomethingWentWrong reference={typeof digest === "string" ? digest : null} onRetry={retry} />;
}
