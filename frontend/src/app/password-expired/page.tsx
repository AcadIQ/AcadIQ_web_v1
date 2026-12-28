"use client";

import { StatusPage, useStatusQuery } from "@/components/status/StatusPage";

export default function PasswordExpiredPage() {
  const { reference } = useStatusQuery();
  return (
    <StatusPage
      icon="password"
      title="Temporary password expired"
      message="The temporary password you were sent is no longer valid."
      next="Ask your college admin to send you a new invitation."
      reference={reference}
      actions={[{ label: "Back to sign in", href: "/login" }]}
    />
  );
}
