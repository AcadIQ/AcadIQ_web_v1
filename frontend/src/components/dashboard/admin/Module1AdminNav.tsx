"use client";

import Link from "next/link";

const ADMIN_ROUTES = [
  { key: "users", label: "Users & Invites", href: "/dashboard/admin" },
  { key: "ownership", label: "Ownership Matrix", href: "/dashboard/admin/ownership" },
  { key: "handover", label: "Hand-Over", href: "/dashboard/admin/handover" },
  { key: "unowned", label: "Unowned Items", href: "/dashboard/admin/unowned" },
  { key: "values", label: "Item Values", href: "/home" },
] as const;

export function Module1AdminNav({
  active,
}: {
  /** "guests" is a development preview and has no menu entry. */
  active: "users" | "ownership" | "handover" | "unowned" | "values" | "guests";
}) {
  return (
    <nav
      aria-label="Identity and ownership administration"
      className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white p-2"
    >
      {ADMIN_ROUTES.map((item) => {
        const isActive = item.key === active;
        return (
          <Link
            key={item.key}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isActive
                ? "bg-[#011F7B] text-white"
                : "text-[#0F172A] hover:bg-[#F8FAFC]"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
