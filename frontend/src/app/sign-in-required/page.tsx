"use client";

import { StatusPage, useStatusQuery } from "@/components/status/StatusPage";

export default function SignInRequiredPage() {
  const { loginHref } = useStatusQuery();
  return (
    <StatusPage
      icon="signIn"
      title="Sign in required"
      message="You need to sign in to see this page."
      next="Sign in and you will be taken back to it."
      actions={[{ label: "Sign in", href: loginHref }]}
    />
  );
}
