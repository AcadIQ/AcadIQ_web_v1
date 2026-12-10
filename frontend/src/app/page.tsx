import type { Metadata } from "next";
import { AuthPortalView } from "@/components/auth/AuthPortalView";

export const metadata: Metadata = {
  title: "AcadIQ — Institutional Access Portal",
  description:
    "Sign in or register with your institutional credentials to access AcadIQ tenant-scoped accreditation, ranking, and ESG intelligence.",
};

export default function HomePage() {
  return <AuthPortalView />;
}
