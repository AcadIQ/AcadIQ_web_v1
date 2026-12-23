"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Save, Shield } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  listRoleWorkspaceItemsModule1,
  saveItemValueModule1,
  verifyItemValueModule1,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import { useSessionDraft } from "@/lib/session/useSessionDraft";
import { useRequireSession } from "@/lib/session/useRequireSession";

interface DraftValuesMap {
  [itemId: string]: string;
}

export default function HomePage() {
  const session = useRequireSession();
  const [items, setItems] = useState<OwnershipItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);

  const { draft, setDraft, clearDraft, restoredFromDraft } =
    useSessionDraft<DraftValuesMap>(session.me?.user_id, "role_workspace_values", {});

  const loadItems = useCallback(async () => {
    if (session.status !== "authenticated" || !session.accessToken) return;
    setLoading(true);
    setError(null);
    const res = await listRoleWorkspaceItemsModule1(session.accessToken);
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to load workspace items.");
      return;
    }
    setItems(res.data);
  }, [session.status, session.accessToken]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleSaveValue = async (item: OwnershipItemRecord) => {
    if (!session.accessToken) return;
    const nextValue = draft[item.id] ?? item.current_value;
    setError(null);
    setNotice(null);
    setBusyItemId(item.id);
    const res = await saveItemValueModule1(session.accessToken, item.id, nextValue);
    setBusyItemId(null);
    if (!res.ok) {
      setError(res.error ?? "Unable to save value.");
      return;
    }
    setNotice(`Saved "${item.item_name}".`);
    clearDraft();
    await loadItems();
  };

  const handleVerifyValue = async (item: OwnershipItemRecord) => {
    if (!session.accessToken) return;
    setError(null);
    setNotice(null);
    setBusyItemId(item.id);
    const res = await verifyItemValueModule1(session.accessToken, item.id);
    setBusyItemId(null);
    if (!res.ok) {
      setError(res.error ?? "Unable to verify value.");
      return;
    }
    setNotice(`Verified "${item.item_name}".`);
    await loadItems();
  };

  const role = session.role ?? "viewer";
  const isOwner = role === "owner";
  const isReviewer = role === "reviewer";
  const isAdmin = role === "admin";
  const isGuest = role === "guest";

  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "item",
      header: "Item",
      render: (row) => (
        <div>
          <div className="font-medium text-[#0F172A]">{row.item_name}</div>
          <div className="text-xs text-[#64748B]">
            {row.category} · End date: {row.end_date ?? "Ongoing"}
          </div>
        </div>
      ),
    },
    {
      key: "value",
      header: "Current Value",
      render: (row) =>
        isOwner ? (
          <input
            type="text"
            aria-label={`Value for ${row.item_name}`}
            value={draft[row.id] ?? row.current_value}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, [row.id]: e.target.value }))
            }
            className="w-40 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
          />
        ) : (
          <span className="font-mono text-sm text-[#0F172A]">
            {row.current_value}
          </span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.status === "verified" ? "on_track" : "watch"}
          label={row.status}
        />
      ),
    },
    {
      key: "actions",
      header: "Action",
      align: "right",
      render: (row) => {
        if (isOwner) {
          return (
            <button
              type="button"
              disabled={busyItemId === row.id}
              onClick={() => handleSaveValue(row)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              Save
            </button>
          );
        }
        if (isReviewer) {
          return (
            <button
              type="button"
              disabled={busyItemId === row.id}
              onClick={() => handleVerifyValue(row)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Verify
            </button>
          );
        }
        return (
          <span className="text-xs text-[#64748B]">Read-only</span>
        );
      },
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ROLE WORKSPACE"
      title={`${role.charAt(0).toUpperCase() + role.slice(1)} Home`}
      subtitle="Scoped institutional workspace for your current role."
    >
      <div className="space-y-5">
        {restoredFromDraft && (
          <AlertMessage
            variant="info"
            title="Unsaved draft restored"
            message="Your unsaved changes from before your session expired have been restored."
          />
        )}

        {error && <AlertMessage variant="error" message={error} />}
        {notice && <AlertMessage variant="success" message={notice} />}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#011F7B]/5 text-[#011F7B]">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                Signed in as {session.me?.full_name || session.email} ({role})
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {isAdmin &&
                  "Administrators manage users, ownership, and guest access, and cannot verify submitted values."}
                {isOwner &&
                  "Owners can edit and save values for active assigned items. Expired assignments are blocked."}
                {isReviewer &&
                  "Reviewers can verify submitted values, except their own most recent edit. User and ownership admin screens are hidden."}
                {role === "viewer" &&
                  "Viewers have read-only access to published institutional metrics."}
                {isGuest &&
                  "Guest access is read-only and scoped to your granted published year."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAdmin && (
              <Link
                href="/dashboard/admin"
                className="rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
              >
                Open Admin Center
              </Link>
            )}
            <Link
              href="/profile"
              className="rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              My Profile
            </Link>
          </div>
        </div>

        <DataTable
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          loading={loading}
          emptyTitle="No items in your workspace"
          emptyDescription="No items are currently available for your role and college."
        />
      </div>
    </DashboardShell>
  );
}
