"use client";

import { StatusPage } from "@/components/status/StatusPage";

export function ConnectionProblem({ onRetry }: { onRetry: () => void }) {
  return (
    <StatusPage
      icon="offline"
      title="Connection problem"
      message="We could not reach AcadIQ. You may be offline, or the service may be unavailable."
      next="Check your internet connection, then try again."
      actions={[{ label: "Retry", onClick: onRetry }]}
    />
  );
}

export function SomethingWentWrong({ reference, onRetry }: { reference?: string | null; onRetry: () => void }) {
  return (
    <StatusPage
      icon="failed"
      title="Something went wrong"
      message="AcadIQ could not finish what you asked for."
      next="Try again. If it keeps happening, tell your college admin and give them the reference below, if one is shown."
      reference={reference}
      actions={[
        { label: "Try again", onClick: onRetry },
        { label: "Go to my home", href: "/home" },
      ]}
    />
  );
}
