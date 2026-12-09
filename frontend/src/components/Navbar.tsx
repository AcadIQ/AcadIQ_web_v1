"use client";

import { useState } from "react";
import Link from "next/link";
import { Menu, X, ShieldCheck, ArrowRight } from "lucide-react";

const NAV_LINKS = [
  { label: "Frameworks", href: "#frameworks" },
  { label: "Architecture", href: "#architecture" },
  { label: "Validation", href: "#validation" },
  { label: "Modules", href: "#modules" },
  { label: "Effort Model", href: "#impact" },
];

export default function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6 lg:px-8">
        <a href="#" className="flex items-center gap-2.5 group">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white shadow-sm transition-colors group-hover:bg-blue-700">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight text-slate-900">
                AcadIQ
              </span>
              <span className="hidden rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-700 sm:inline-block">
                v1 Architecture
              </span>
            </div>
            <span className="text-[11px] font-medium text-slate-500 leading-none">
              Institutional Intelligence
            </span>
          </div>
        </a>

        <nav className="hidden items-center gap-7 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-slate-600 transition-colors hover:text-slate-950"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden items-center gap-2.5 md:flex">
          <Link
            href="/dashboard/admin"
            className="rounded-lg px-3 py-2 text-sm font-medium text-[#64748B] transition-colors hover:bg-[#F8FAFC] hover:text-[#011F7B]"
          >
            Admin
          </Link>
          <Link
            href="/dashboard"
            className="rounded-lg px-3.5 py-2 text-sm font-semibold text-[#154CB3] transition-colors hover:bg-[#011F7B]/5"
          >
            Overview Dashboard
          </Link>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#011F7B] px-4 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#154CB3]"
          >
            Open Module 01
            <ArrowRight className="h-3.5 w-3.5 text-[#FFBA09]" />
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-label="Toggle navigation menu"
          className="inline-flex items-center justify-center rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-slate-200 bg-white px-4 py-4 md:hidden">
          <div className="flex flex-col gap-3">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-2 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                {link.label}
              </a>
            ))}
            <Link
              href="/dashboard/admin"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg border border-[#E2E8F0] px-4 py-2 text-center text-sm font-semibold text-[#011F7B] hover:bg-[#F8FAFC]"
            >
              Admin Control Center
            </Link>
            <Link
              href="/dashboard"
              onClick={() => setMobileOpen(false)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#011F7B] px-4 py-2.5 text-sm font-semibold text-white"
            >
              Open Module 01 Dashboard
              <ArrowRight className="h-4 w-4 text-[#FFBA09]" />
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
