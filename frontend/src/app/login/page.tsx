import type { Metadata } from "next";
import { AuthPortalView } from "@/components/auth/AuthPortalView";

export const metadata: Metadata = {
  title: "Sign In | AcadIQ Institutional Access",
  description:
    "Authenticate with your institutional credentials for tenant-scoped access to AcadIQ.",
};

export default function LoginPage() {
  return <AuthPortalView />;
}
