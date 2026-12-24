import type { Metadata } from "next";
import type { ReactNode } from "react";

// People arrive here with a one-time token, so send no referrer and stay out of search.
export const metadata: Metadata = {
  title: "Set New Password | AcadIQ",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function ResetPasswordLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
