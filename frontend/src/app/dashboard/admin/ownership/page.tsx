"use client";

import { useState } from "react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { ItemCell } from "@/components/dashboard/UserActivityTables";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  assignOwnershipModule1,
  endOwnershipModule1,
  listOwnershipItemsModule1,
  type OwnershipItemRecord,
  type OwnershipPerson,
} from "@/lib/api/module1";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";
import { institutionToday } from "@/lib/institutionDate";
import { getRoleLabel, isAssignableRole } from "@/lib/roles";
import { useApiResource } from "@/lib/session/useApiResource";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";

const loadMatrix = () => listOwnershipItemsModule1();

/** A change starts today, or on the item's own start date if that is still to come. */
function getChangeStartDate(item: OwnershipItemRecord): string {
  const today = institutionToday();
  return item.start_date && item.start_date > today ? item.start_date : today;
}

function PersonOptions({
  people,
  current,
}: {
  people: OwnershipPerson[];
  /** Whoever holds the item now, listed even if they could not be picked today. */
  current?: { id: string | null; name: string | null };
}) {
  const isListed = !current?.id || people.some((u) => u.id === current.id);
  return (
    <>
      {!isListed && current?.id && (
        <option value={current.id} disabled>
          {current.name ?? "Current holder"}
        </option>
      )}
      {people.map((u) => (
        <option key={u.id} value={u.id}>
          {u.full_name} ({getRoleLabel(u.role)})
        </option>
      ))}
    </>
  );
}

function OwnershipMatrixContent() {
  const matrix = useApiResource(loadMatrix, "Unable to load ownership matrix.");
  const handleAuthError = useAuthErrorHandler();
  const people = (matrix.data?.users ?? []).filter(
    (u) => u.active && isAssignableRole(u.role),
  );
  const [actionError, setActionError] = useState<RequestFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [bulkOwnerId, setBulkOwnerId] = useState("");
  const [bulkDeputyId, setBulkDeputyId] = useState("");
  const [bulkStartDate, setBulkStartDate] = useState(institutionToday);
  const [bulkEndDate, setBulkEndDate] = useState("");

  const [endTarget, setEndTarget] = useState<OwnershipItemRecord | null>(null);

  const handleAssign = async (
    itemIds: string[],
    ownerId: string | null,
    deputyId: string | null,
    startDate: string,
    endDate: string,
  ): Promise<boolean> => {
    setActionError(null);
    setNotice(null);
    setBusy(true);
    const res = await assignOwnershipModule1({
      itemIds,
      ownerId,
      deputyId,
      startDate,
      endDate,
    });
    if (handleAuthError(res)) return false;
    if (res.ok) {
      setNotice(`Updated ownership for ${itemIds.length} item(s).`);
      await matrix.reload();
    } else {
      setActionError(toRequestFailure(res, "Unable to assign ownership."));
    }
    setBusy(false);
    return res.ok;
  };

  const handleBulkAssign = async () => {
    const isSaved = await handleAssign(
      selectedItemIds,
      bulkOwnerId || null,
      bulkDeputyId || null,
      bulkStartDate,
      bulkEndDate,
    );
    if (isSaved) setSelectedItemIds([]);
  };

  const handleConfirmEndOwnership = async () => {
    if (!endTarget) return;
    setActionError(null);
    setNotice(null);
    setBusy(true);
    const res = await endOwnershipModule1(endTarget.id);
    if (handleAuthError(res)) return;
    setEndTarget(null);
    if (res.ok) {
      setNotice(`Ended ownership for "${endTarget.title}".`);
      await matrix.reload();
    } else {
      setActionError(toRequestFailure(res, "Unable to end ownership."));
    }
    setBusy(false);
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
      render: (row) => <ItemCell item={row} />,
    },
    {
      key: "owner",
      header: "Primary Owner",
      render: (row) => (
        <select
          aria-label={`Primary owner for ${row.title}`}
          value={row.owner_id ?? ""}
          disabled={busy}
          onChange={(e) =>
            void handleAssign(
              [row.id],
              e.target.value || null,
              row.deputy_id,
              getChangeStartDate(row),
              row.end_date ?? ""
            )
          }
          className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A] disabled:opacity-50"
        >
          <option value="">Unassigned</option>
          <PersonOptions
            people={people}
            current={{ id: row.owner_id, name: row.owner_name }}
          />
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
          disabled={busy}
          onChange={(e) =>
            void handleAssign(
              [row.id],
              row.owner_id,
              e.target.value || null,
              getChangeStartDate(row),
              row.end_date ?? ""
            )
          }
          className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1 text-xs text-[#0F172A] disabled:opacity-50"
        >
          <option value="">None</option>
          <PersonOptions
            people={people}
            current={{ id: row.deputy_id, name: row.deputy_name }}
          />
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
        row.owner_id || row.deputy_id ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => setEndTarget(row)}
            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
          >
            End ownership
          </button>
        ) : (
          <span className="text-xs text-[#64748B]">—</span>
        ),
    },
  ];

  return (
      <div className="space-y-4">
        {matrix.failure && (
          <ErrorBanner {...matrix.failure} onRetry={() => void matrix.reload()} />
        )}
        {actionError && <AlertMessage tone="error" {...actionError} />}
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
                <option value="">None</option>
                <PersonOptions people={people} />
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
                <PersonOptions people={people} />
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
              disabled={busy || !bulkStartDate || (!bulkOwnerId && !bulkDeputyId)}
              onClick={() => void handleBulkAssign()}
              className="rounded-xl bg-[#011F7B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
            >
              Apply to {selectedItemIds.length} items
            </button>
            <p className="w-full text-xs text-[#64748B]">
              This sets both roles. Choosing None ends that role on every
              selected item.
            </p>
          </div>
        )}

        {(matrix.data || matrix.loading) && (
        <DataTable
          caption="Ownership matrix"
          columns={columns}
          rows={matrix.data?.items ?? []}
          rowKey={(row) => row.id}
          loading={matrix.loading}
          emptyMessage="Items in this college's ownership matrix will appear here."
        />
        )}

        <ConfirmDialog
          open={Boolean(endTarget)}
          title="End item ownership?"
          description={
            endTarget
              ? `End ownership for "${endTarget.title}" today? The owner and deputy will no longer be able to edit it, and it will move to Unowned Items.`
              : ""
          }
          confirmLabel="End ownership"
          tone="danger"
          busy={busy}
          onCancel={() => setEndTarget(null)}
          onConfirm={() => void handleConfirmEndOwnership()}
        />
      </div>
  );
}

export default function OwnershipMatrixPage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · OWNERSHIP"
      title="Ownership Matrix"
      subtitle="Assign one Primary Owner and one Deputy per item, set start/end dates, or bulk assign."
      requireAdmin
    >
      <Module1AdminNav active="ownership" />
      <OwnershipMatrixContent />
    </DashboardShell>
  );
}
