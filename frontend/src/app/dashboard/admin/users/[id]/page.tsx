"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  getUserDetailModule1,
  type OwnershipItemRecord,
  type SignInEventRecord,
} from "@/lib/api/module1";
import type { AdminUserRecord } from "@/lib/api/users";
import { useRequireSession } from "@/lib/session/useRequireSession";

function AdminUserDetailContent() {
  const params = useParams<{ id: string }>();
  const userId = params?.id ?? "";
  const session = useRequireSession({ requireAdmin: true });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<AdminUserRecord | null>(null);
  const [ownedItems, setOwnedItems] = useState<OwnershipItemRecord[]>([]);
  const [signIns, setSignIns] = useState<SignInEventRecord[]>([]);

  useEffect(() => {
    if (session.status !== "authenticated" || !userId) {
      return;
    }
    let cancelled = false;
    void getUserDetailModule1(userId).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.error ?? "Unable to load user details.");
        return;
      }
      setUser(res.data.user);
      setOwnedItems(res.data.ownedItems);
      setSignIns(res.data.recentSignIns);
    });
    return () => {
      cancelled = true;
    };
  }, [session.status, userId]);

  const itemColumns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "name",
      header: "Item",
      render: (row) => (
        <div>
          <div className="font-medium text-[#0F172A]">{row.title}</div>
          <div className="text-xs text-[#64748B]">
            {row.code} · {row.framework}
          </div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Assignment",
      render: (row) =>
        row.owner_id === userId ? "Primary Owner" : "Deputy",
    },
    {
      key: "dates",
      header: "Period",
      render: (row) => `${row.start_date ?? "—"} – ${row.end_date ?? "Ongoing"}`,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.verified ? "on_track" : "watch"}
          label={row.verified ? "verified" : "pending"}
        />
      ),
    },
  ];

  const signInColumns: DataTableColumn<SignInEventRecord>[] = [
    {
      key: "at",
      header: "Timestamp",
      render: (row) => new Date(row.at).toLocaleString(),
    },
    {
      key: "method",
      header: "Method",
      render: (row) => row.method,
    },
    {
      key: "result",
      header: "Outcome",
      render: (row) => (
        <StatusBadge
          status={row.result === "success" ? "on_track" : "at_risk"}
          label={row.result}
        />
      ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · USER DETAIL"
      title={user ? user.full_name : "User Detail"}
      subtitle="Role, account status, assigned ownership items, and recent sign-in activity."
      requireAdmin
    >
      <Module1AdminNav active="users" />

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

        {error && <AlertMessage tone="error" message={error} />}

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
                {user.role}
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
          <DataTable
            caption="Owned items"
            columns={itemColumns}
            rows={ownedItems}
            rowKey={(row) => row.id}
            loading={loading}
            emptyMessage="This user is not currently assigned as primary owner or deputy on any item."
          />
        </div>

        <div className="space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A]">Recent Sign-Ins</h2>
          <DataTable
            caption="Recent sign-ins"
            columns={signInColumns}
            rows={signIns}
            rowKey={(row) => row.id}
            loading={loading}
            emptyMessage="Sign-in attempts for this user will appear here."
          />
        </div>
      </div>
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
      <AdminUserDetailContent />
    </Suspense>
  );
}
