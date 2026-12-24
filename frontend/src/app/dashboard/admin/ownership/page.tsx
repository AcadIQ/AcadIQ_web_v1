"use client";

import { useCallback, useEffect, useState } from "react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  assignOwnershipModule1,
  endOwnershipModule1,
  listOwnershipItemsModule1,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import type { AdminUserRecord } from "@/lib/api/users";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function OwnershipMatrixPage() {
  const session = useRequireSession({ requireAdmin: true });
  const [items, setItems] = useState<OwnershipItemRecord[]>([]);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [bulkOwnerId, setBulkOwnerId] = useState<string>("");
  const [bulkDeputyId, setBulkDeputyId] = useState<string>("");
  const [bulkStartDate, setBulkStartDate] = useState<string>("");
  const [bulkEndDate, setBulkEndDate] = useState<string>("");

  const [endTarget, setEndTarget] = useState<OwnershipItemRecord | null>(null);

  const loadData = useCallback(async () => {
    if (session.status !== "authenticated") return;
    setLoading(true);
    setError(null);
    const res = await listOwnershipItemsModule1();
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to load ownership matrix.");
      return;
    }
    setItems(res.data.items);
    setUsers(res.data.users.filter((u) => u.active));
  }, [session.status]);

  useEffect(() => {
    queueMicrotask(() => {
      setBulkStartDate((prev) => prev || new Date().toISOString().slice(0, 10));
    });
  }, []);

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void listOwnershipItemsModule1().then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (!res.ok || !res.data) {
        setError(res.error ?? "Unable to load ownership matrix.");
        return;
      }
      setItems(res.data.items);
      setUsers(res.data.users.filter((u) => u.active));
    });
    return () => {
      cancelled = true;
    };
  }, [session.status]);

  const handleAssign = async (
    itemIds: string[],
    ownerId: string | null,
    deputyId: string | null,
    startDate: string,
    endDate: string
  ) => {
    if (itemIds.length === 0) return;
    setError(null);
    setNotice(null);
    const res = await assignOwnershipModule1({
      itemIds,
      ownerId,
      deputyId,
      startDate,
      endDate,
    });
    if (!res.ok) {
      setError(res.error ?? "Unable to assign ownership.");
      return;
    }
    setNotice(`Updated ownership for ${itemIds.length} item(s).`);
    setSelectedItemIds([]);
    await loadData();
  };

  const handleConfirmEndOwnership = async () => {
    if (!endTarget) return;
    setError(null);
    setNotice(null);
    const res = await endOwnershipModule1(endTarget.id);
    setEndTarget(null);
    if (!res.ok) {
      setError(res.error ?? "Unable to end ownership.");
      return;
    }
    setNotice(`Ended ownership for "${endTarget.title}".`);
    await loadData();
  };

  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "select",
      header: "",
      render: (row) => (
        <input
          type="checkbox"
          aria-label={`Select ${row.title}`}
          checked={selectedItemIds.includes(row.id)}
          onChange={(e) => {
            setSelectedItemIds((prev) =>
              e.target.checked
                ? [...prev, row.id]
                : prev.filter((id) => id !== row.id)
            );
          }}
        />
      ),
    },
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
      key: "owner",
      header: "Primary Owner",
      render: (row) => (
        <select
          aria-label={`Primary owner for ${row.title}`}
          value={row.owner_id ?? ""}
          onChange={(e) =>
            void handleAssign(
              [row.id],
              e.target.value || null,
              row.deputy_id,
              row.start_date ?? bulkStartDate,
              row.end_date ?? ""
            )
          }
          className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A]"
        >
          <option value="">Unassigned</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name} ({u.role})
            </option>
          ))}
        </select>
      ),
    },
    {
      key: "deputy",
      header: "Deputy",
      render: (row) => (
        <select
          aria-label={`Deputy for ${row.title}`}
          value={row.deputy_id ?? ""}
          onChange={(e) =>
            void handleAssign(
              [row.id],
              row.owner_id,
              e.target.value || null,
              row.start_date ?? bulkStartDate,
              row.end_date ?? ""
            )
          }
          className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A]"
        >
          <option value="">None</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name}
            </option>
          ))}
        </select>
      ),
    },
    {
      key: "period",
      header: "Start / End",
      render: (row) => (
        <span className="text-xs text-[#64748B]">
          {row.start_date ?? "—"} – {row.end_date ?? "Ongoing"}
        </span>
      ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.owner_id ? "on_track" : "at_risk"}
          label={row.owner_id ? "Assigned" : "Unowned"}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (row) =>
        row.owner_id ? (
          <button
            type="button"
            onClick={() => setEndTarget(row)}
            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            End ownership
          </button>
        ) : (
          <span className="text-xs text-[#64748B]">—</span>
        ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · OWNERSHIP"
      title="Ownership Matrix"
      subtitle="Assign one Primary Owner and one Deputy per item, set start/end dates, or bulk assign."
      requireAdmin
    >
      <Module1AdminNav active="ownership" />

      <div className="space-y-4">
        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        {selectedItemIds.length > 0 && (
          <div className="rounded-2xl border border-[#154CB3]/25 bg-white p-4 flex flex-wrap items-end gap-3">
            <div className="text-xs font-semibold text-[#011F7B]">
              Bulk assign ({selectedItemIds.length} selected):
            </div>
            <label className="text-xs">
              <span className="block text-[#64748B] mb-1">Primary Owner</span>
              <select
                aria-label="Bulk primary owner"
                value={bulkOwnerId}
                onChange={(e) => setBulkOwnerId(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              >
                <option value="">Select owner...</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              <span className="block text-[#64748B] mb-1">Deputy</span>
              <select
                aria-label="Bulk deputy"
                value={bulkDeputyId}
                onChange={(e) => setBulkDeputyId(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              >
                <option value="">None</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              <span className="block text-[#64748B] mb-1">Start Date</span>
              <input
                type="date"
                value={bulkStartDate}
                onChange={(e) => setBulkStartDate(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="text-xs">
              <span className="block text-[#64748B] mb-1">End Date (optional)</span>
              <input
                type="date"
                value={bulkEndDate}
                onChange={(e) => setBulkEndDate(e.target.value)}
                className="rounded-lg border border-[#E2E8F0] px-2.5 py-1.5 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                void handleAssign(
                  selectedItemIds,
                  bulkOwnerId || null,
                  bulkDeputyId || null,
                  bulkStartDate,
                  bulkEndDate
                )
              }
              className="rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3]"
            >
              Apply to {selectedItemIds.length} items
            </button>
          </div>
        )}

        <DataTable
          caption="Ownership matrix"
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          loading={loading}
          emptyMessage="Items in this college's ownership matrix will appear here."
        />

        <ConfirmDialog
          open={Boolean(endTarget)}
          title="End item ownership?"
          description={
            endTarget
              ? `End ownership for "${endTarget.title}" effective today? The item will move to the Unowned Items queue.`
              : ""
          }
          confirmLabel="End ownership"
          tone="danger"
          onCancel={() => setEndTarget(null)}
          onConfirm={() => void handleConfirmEndOwnership()}
        />
      </div>
    </DashboardShell>
  );
}
