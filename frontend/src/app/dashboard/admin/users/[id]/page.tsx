"use client";

import { Suspense, useCallback } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import {
  OwnedItemsTable,
  RecentSignInsTable,
} from "@/components/dashboard/UserActivityTables";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { getUserDetailModule1 } from "@/lib/api/module1";
import { getRoleLabel } from "@/lib/roles";
import { useApiResource } from "@/lib/session/useApiResource";

function UserDetailContent({ userId }: { userId: string }) {
  const loadUser = useCallback(() => getUserDetailModule1(userId), [userId]);
  const detail = useApiResource(loadUser, "Unable to load user details.");
  const user = detail.data?.user;

  return (
      <div className="space-y-6">
        <div>
          <Link
            href="/dashboard/admin"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Users
          </Link>
        </div>

        {detail.failure && (
          <ErrorBanner
            {...detail.failure}
            onRetry={() => void detail.reload()}
          />
        )}

        {user && (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold text-[#0F172A]">
                {user.full_name}
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {user.email}
                {user.username ? ` · @${user.username}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#011F7B]/10 px-3 py-1 text-xs font-semibold uppercase text-[#011F7B]">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {getRoleLabel(user.role)}
              </span>
              <StatusBadge
                status={user.active ? "on_track" : "at_risk"}
                label={user.active ? "Active" : "Disabled"}
              />
            </div>
          </div>
        )}

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A]">Owned Items</h2>
          <OwnedItemsTable
            items={detail.data?.ownedItems ?? []}
            userId={userId}
            loading={detail.loading}
            emptyMessage="This user has no items as primary owner or deputy."
          />
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A]">Recent Sign-Ins</h2>
          <RecentSignInsTable
            signIns={detail.data?.recentSignIns ?? []}
            loading={detail.loading}
          />
        </div>
      </div>
  );
}

function AdminUserDetail() {
  const userId = useParams<{ id: string }>()?.id ?? "";
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · USER DETAIL"
      title="User Detail"
      subtitle="Role, account status, assigned items, and recent sign-ins."
      requireAdmin
    >
      <Module1AdminNav active="users" />
      <UserDetailContent key={userId} userId={userId} />
    </DashboardShell>
  );
}

export default function AdminUserDetailPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-[#64748B]">
          Loading user details...
        </div>
      }
    >
      <AdminUserDetail />
    </Suspense>
  );
}
