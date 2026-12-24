"use client";

import { useCallback, useState } from "react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { ItemCell } from "@/components/dashboard/UserActivityTables";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import {
  assignOwnershipModule1,
  listOwnershipItemsModule1,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";
import { institutionToday } from "@/lib/institutionDate";
import { getRoleLabel, isAssignableRole } from "@/lib/roles";
import { useApiResource } from "@/lib/session/useApiResource";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";

function UnownedItemsContent() {
  const loadUnowned = useCallback(
    () => listOwnershipItemsModule1({ unownedOnly: true }),
    [],
  );
  const matrix = useApiResource(loadUnowned, "Unable to load items with no owner.");
  const handleAuthError = useAuthErrorHandler();
  const [actionError, setActionError] = useState<RequestFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const people = (matrix.data?.users ?? []).filter(
    (u) => u.active && isAssignableRole(u.role),
  );

  const handleQuickAssign = async (
    item: OwnershipItemRecord,
    ownerId: string,
  ) => {
    setActionError(null);
    setNotice(null);
    setBusyItemId(item.id);
    const res = await assignOwnershipModule1({
      itemIds: [item.id],
      ownerId,
      // Sending no deputy would end the deputy the item already has.
      deputyId: item.deputy_id === ownerId ? null : item.deputy_id,
      startDate: institutionToday(),
      endDate: "",
    });
    if (handleAuthError(res)) return;
    if (res.ok) {
      setNotice(`Assigned owner for "${item.title}".`);
      await matrix.reload();
    } else {
      setActionError(toRequestFailure(res, "Unable to assign owner."));
    }
    setBusyItemId(null);
  };

  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "item",
      header: "Unowned Item",
      render: (row) => <ItemCell item={row} />,
    },
    {
      key: "value",
      header: "Current Value",
      render: (row) => (
        <span className="font-mono text-xs">{row.value_text || "—"}</span>
      ),
    },
    {
      key: "deputy",
      header: "Deputy",
      render: (row) => row.deputy_name ?? "—",
    },
    {
      key: "assign",
      header: "Assign Primary Owner",
      align: "right",
      render: (row) => (
        <select
          aria-label={`Assign owner for ${row.title}`}
          value=""
          disabled={busyItemId !== null}
          onChange={(e) => void handleQuickAssign(row, e.target.value)}
          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] disabled:opacity-50"
        >
          <option value="" disabled>
            Select owner...
          </option>
          {people.map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name} ({getRoleLabel(u.role)})
            </option>
          ))}
        </select>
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

      {(matrix.data || matrix.loading) && (
        <DataTable
          caption="Unowned items"
          columns={columns}
          rows={matrix.data?.items ?? []}
          rowKey={(row) => row.id}
          loading={matrix.loading}
          emptyMessage="Every item has an owner."
        />
      )}
    </div>
  );
}

export default function UnownedItemsPage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · UNOWNED"
      title="Unowned Items Queue"
      subtitle="Items without an active primary owner that require assignment."
      requireAdmin
    >
      <Module1AdminNav active="unowned" />
      <UnownedItemsContent />
    </DashboardShell>
  );
}
