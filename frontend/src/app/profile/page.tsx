"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, ShieldCheck, UserCheck } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import {
  OwnedItemsTable,
  RecentSignInsTable,
} from "@/components/dashboard/UserActivityTables";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { getMyProfileModule1, signOutModule1 } from "@/lib/api/module1";
import { getRoleLabel } from "@/lib/roles";
import { useDashboardSession } from "@/lib/session/sessionContext";
import { useApiResource } from "@/lib/session/useApiResource";
import { getRoleHomePath } from "@/lib/session/useRequireSession";
import { clearAllDraftsForUser } from "@/lib/session/useSessionDraft";

function ProfileContent() {
  const router = useRouter();
  const session = useDashboardSession();
  const profile = useApiResource(
    getMyProfileModule1,
    "Unable to load your profile.",
  );
  const collegeName = session.me?.institution_name;

  const handleSignOut = async () => {
    clearAllDraftsForUser(session.me?.user_id);
    await signOutModule1();
    router.replace("/login");
  };

  return (
      <div className="space-y-6">
        {profile.failure && (
          <ErrorBanner
            {...profile.failure}
            onRetry={() => void profile.reload()}
          />
        )}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#011F7B]/5 text-[#011F7B]">
                <UserCheck className="h-5 w-5" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-base font-bold text-[#0F172A]">
                  {session.me?.full_name || session.email || "Institutional User"}
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  {session.email}
                  {session.username ? ` · @${session.username}` : ""}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#011F7B]/10 px-2.5 py-0.5 text-xs font-semibold uppercase text-[#011F7B]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {getRoleLabel(session.role ?? "viewer")}
                  </span>
                  {collegeName && (
                    <span className="rounded-full bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-0.5 text-xs text-[#64748B]">
                      {collegeName}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                href={getRoleHomePath(session.role)}
                className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                Role Home
              </Link>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign Out
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A]">
            My Assigned Ownership Items
          </h2>
          <OwnedItemsTable
            items={profile.data?.ownedItems ?? []}
            userId={session.me?.user_id ?? ""}
            loading={profile.loading}
            emptyMessage="Items given to you as Primary Owner or Deputy appear here."
          />
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A]">My Recent Sign-Ins</h2>
          <RecentSignInsTable
            signIns={profile.data?.recentSignIns ?? []}
            loading={profile.loading}
          />
        </div>
      </div>
  );
}

export default function ProfilePage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MY PROFILE"
      title="Account & Ownership Profile"
      subtitle="Your institutional identity, assigned role, and current data ownership."
    >
      <ProfileContent />
    </DashboardShell>
  );
}
