"use client";

import { StatusPage, useStatusQuery } from "@/components/status/StatusPage";

export default function SessionExpiredPage() {
  const { loginHref, reference } = useStatusQuery();
  return (
    <StatusPage
      icon="expired"
      title="Session expired"
      message="Your session has ended. What you typed and had not saved is kept in this browser tab."
      next="Sign in again in this tab and it will be put back."
      reference={reference}
      actions={[{ label: "Sign in again", href: loginHref }]}
    />
  );
}
