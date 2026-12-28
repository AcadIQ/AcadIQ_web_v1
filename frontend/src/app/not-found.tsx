import { StatusPage } from "@/components/status/StatusPage";

export default function NotFound() {
  return (
    <StatusPage
      icon="missing"
      title="Page not found"
      message="There is no page at this address."
      next="Check the address, or go to your home page."
      actions={[{ label: "Go to my home", href: "/home" }]}
    />
  );
}
