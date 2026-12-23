"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LogOut, ShieldCheck, UserCheck } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  getMyProfileModule1,
  listRoleWorkspaceItemsModule1,
  signOutModule1,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import { clearAllDraftsForUser } from "@/lib/session/useSessionDraft";
import { getRoleHomePath, useRequireSession } from "@/lib/session/useRequireSession";

export default function ProfilePage() {
  const router = useRouter();
  const session = useRequireSession();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ownedItems, setOwnedItems] = useState<OwnershipItemRecord[]>([]);
  const [collegeName, setCollegeName] = useState<string | null>(null);

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void Promise.all([
      getMyProfileModule1(),
      listRoleWorkspaceItemsModule1(),
    ]).then(([profileRes, itemsRes]) => {
      if (cancelled) return;
      setLoading(false);
      if (!profileRes.ok || !profileRes.data) {
        setError(profileRes.error ?? "Unable to load profile.");
        return;
      }
      setCollegeName(profileRes.data.collegeName);
      if (itemsRes.ok && itemsRes.data) {
        const uid = profileRes.data.user.id;
        setOwnedItems(
          itemsRes.data.filter((i) => i.owner_id === uid || i.deputy_id === uid)
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [session.status]);

  const handleSignOut = async () => {
    clearAllDraftsForUser(session.me?.user_id);
    await signOutModule1();
    router.replace("/login");
  };

  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "item",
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
      header: "Responsibility",
      render: (row) =>
        row.owner_id === session.me?.user_id ? "Primary Owner" : "Deputy",
    },
    {
      key: "dates",
      header: "Period",
      render: (row) =>
        `${row.start_date ?? "—"} – ${row.end_date ?? "Ongoing"}`,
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

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MY PROFILE"
      title="Account & Ownership Profile"
      subtitle="Your institutional identity, assigned role, and current data ownership."
    >
      <div className="space-y-6">
        {error && <AlertMessage tone="error" message={error} />}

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
                    {session.role ?? "viewer"}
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
          <DataTable
            caption="My assigned ownership items"
            columns={columns}
            rows={ownedItems}
            rowKey={(row) => row.id}
            loading={loading}
            emptyMessage="Items assigned to you as Primary Owner or Deputy will appear here."
          />
        </div>
      </div>
    </DashboardShell>
  );
}
