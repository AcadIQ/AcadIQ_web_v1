"use client";

import { useEffect, useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import {
  executeHandoverModule1,
  listUsersModule1,
  previewHandoverModule1,
  type HandoverPreviewResult,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import type { AdminUserRecord } from "@/lib/api/users";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function HandoverPage() {
  const session = useRequireSession({ requireAdmin: true });
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [fromUserId, setFromUserId] = useState("");
  const [toUserId, setToUserId] = useState("");
  const [preview, setPreview] = useState<HandoverPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (session.status !== "authenticated" || !session.accessToken) return;
    void listUsersModule1(session.accessToken, 100).then((res) => {
      if (res.ok && res.data) {
        setUsers(res.data.items.filter((u) => u.active));
      }
    });
  }, [session.status, session.accessToken]);

  const handlePreview = async () => {
    if (!session.accessToken || !fromUserId || !toUserId) return;
    setError(null);
    setNotice(null);
    setLoadingPreview(true);
    const res = await previewHandoverModule1(
      session.accessToken,
      fromUserId,
      toUserId
    );
    setLoadingPreview(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to preview hand-over.");
      return;
    }
    setPreview(res.data);
  };

  const handleExecute = async () => {
    if (!session.accessToken || !fromUserId || !toUserId) return;
    setSubmitting(true);
    setError(null);
    const res = await executeHandoverModule1(
      session.accessToken,
      fromUserId,
      toUserId
    );
    setSubmitting(false);
    setConfirmOpen(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Hand-over failed; no items were transferred.");
      return;
    }
    setNotice(
      `Hand-over complete: transferred ${res.data.transferred_count} item(s) atomically.`
    );
    setPreview(null);
  };

  const previewColumns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "item",
      header: "Item",
      render: (row) => (
        <div>
          <div className="font-medium text-[#0F172A]">{row.item_name}</div>
          <div className="text-xs text-[#64748B]">{row.category}</div>
        </div>
      ),
    },
    {
      key: "role",
      header: "Current Role",
      render: (row) =>
        row.owner_id === fromUserId ? "Primary Owner" : "Deputy",
    },
    {
      key: "status",
      header: "Status",
      render: (row) => row.status,
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · HAND-OVER"
      title="Atomic Ownership Hand-Over"
      subtitle="Transfer all owned items and open tasks from a leaving user to an active successor in one atomic step."
      requireAdmin
    >
      <Module1AdminNav active="handover" />

      <div className="space-y-5">
        {error && <AlertMessage variant="error" message={error} />}
        {notice && <AlertMessage variant="success" message={notice} />}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="text-xs font-semibold text-[#0F172A]">
              <span className="block mb-1.5">Leaving User (From)</span>
              <select
                aria-label="Leaving user"
                value={fromUserId}
                onChange={(e) => {
                  setFromUserId(e.target.value);
                  setPreview(null);
                }}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
              >
                <option value="">Select user...</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.email})
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-[#0F172A]">
              <span className="block mb-1.5">Successor (To)</span>
              <select
                aria-label="Successor user"
                value={toUserId}
                onChange={(e) => {
                  setToUserId(e.target.value);
                  setPreview(null);
                }}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
              >
                <option value="">Select successor...</option>
                {users
                  .filter((u) => u.id !== fromUserId)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.full_name} ({u.email})
                    </option>
                  ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={!fromUserId || !toUserId || loadingPreview}
              onClick={() => void handlePreview()}
              className="inline-flex items-center gap-2 rounded-xl border border-[#011F7B] bg-white px-4 py-2 text-xs font-semibold text-[#011F7B] hover:bg-[#011F7B]/5 disabled:opacity-50"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {loadingPreview ? "Loading preview..." : "Preview Hand-Over"}
            </button>

            {preview && preview.items.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmOpen(true)}
                className="rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
              >
                Confirm &amp; Execute Hand-Over ({preview.items.length} items)
              </button>
            )}
          </div>
        </div>

        {preview && (
          <div className="space-y-3">
            <div className="text-xs font-semibold text-[#0F172A]">
              Preview: {preview.items.length} item(s) · {preview.open_tasks} open
              task(s)
            </div>
            <DataTable
              columns={previewColumns}
              rows={preview.items}
              rowKey={(row) => row.id}
              emptyTitle="No items to transfer"
              emptyDescription="The selected user has no assigned primary or deputy items."
            />
          </div>
        )}

        <ConfirmDialog
          open={confirmOpen}
          title="Execute atomic hand-over?"
          description={
            preview
              ? `Transfer all ${preview.items.length} item(s) and ${preview.open_tasks} open task(s) from ${preview.from_user.full_name} to ${preview.to_user.full_name}? All items transfer together or none do.`
              : ""
          }
          confirmLabel="Execute Hand-Over"
          loading={submitting}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => void handleExecute()}
        />
      </div>
    </DashboardShell>
  );
}
