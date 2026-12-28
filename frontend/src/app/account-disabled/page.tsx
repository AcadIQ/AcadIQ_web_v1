"use client";

import { StatusPage, useStatusQuery } from "@/components/status/StatusPage";

export default function AccountDisabledPage() {
  const { reference } = useStatusQuery();
  return (
    <StatusPage
      icon="disabled"
      title="Account disabled"
      message="This account has been disabled, so it cannot be used to sign in."
      next="Contact your college admin."
      reference={reference}
      actions={[{ label: "Back to sign in", href: "/login" }]}
    />
  );
}
