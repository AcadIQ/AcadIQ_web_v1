"use client";

import { StatusPage, useStatusQuery } from "@/components/status/StatusPage";

export default function AccessDeniedPage() {
  const { reason, reference } = useStatusQuery();
  return (
    <StatusPage
      icon="denied"
      title="Access Denied"
      message={
        reason === "admin_required"
          ? "Administrator access is required to view that screen."
          : reason === "role_forbidden"
            ? "Your current role does not have permission to view that screen."
            : "You do not have permission to access this area."
      }
      next="Go to your home page. If you need this screen, ask your college admin."
      reference={reference}
      actions={[
        { label: "Go to my home", href: "/home" },
        { label: "Sign in as another user", href: "/login" },
      ]}
    />
  );
}
