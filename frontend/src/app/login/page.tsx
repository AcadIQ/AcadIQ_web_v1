import type { Metadata } from "next";
import { AuthPortalView } from "@/components/auth/AuthPortalView";

export const metadata: Metadata = {
  title: "Sign In | AcadIQ Institutional Access",
  description:
    "Sign in with your institutional credentials to access AcadIQ.",
};

export default function LoginPage() {
  return <AuthPortalView />;
}
