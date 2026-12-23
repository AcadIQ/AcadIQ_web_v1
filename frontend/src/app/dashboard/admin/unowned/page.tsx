"use client";

import { useCallback, useEffect, useState } from "react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import {
  assignOwnershipModule1,
  listOwnershipItemsModule1,
  listUsersModule1,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import type { AdminUserRecord } from "@/lib/api/users";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function UnownedItemsPage() {
  const session = useRequireSession({ requireAdmin: true });
  const [items, setItems] = useState<OwnershipItemRecord[]>([]);
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (session.status !== "authenticated" || !session.accessToken) return;
    setLoading(true);
    setError(null);
    const [itemsRes, usersRes] = await Promise.all([
      listOwnershipItemsModule1(session.accessToken, true),
      listUsersModule1(session.accessToken, 100),
    ]);
    setLoading(false);
    if (!itemsRes.ok || !itemsRes.data) {
      setError(itemsRes.error ?? "Unable to load unowned items.");
      return;
    }
    setItems(itemsRes.data);
    if (usersRes.ok && usersRes.data) {
      setUsers(usersRes.data.items.filter((u) => u.active));
    }
  }, [session.status, session.accessToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleQuickAssign = async (
    item: OwnershipItemRecord,
    ownerId: string
  ) => {
    if (!session.accessToken || !ownerId) return;
    setError(null);
    setNotice(null);
    const today = new Date().toISOString().slice(0, 10);
    const res = await assignOwnershipModule1(session.accessToken, {
      itemIds: [item.id],
      ownerId,
      deputyId: null,
      startDate: today,
      endDate: null,
    });
    if (!res.ok) {
      setError(res.error ?? "Unable to assign owner.");
      return;
    }
    setNotice(`Assigned owner for "${item.item_name}".`);
    await loadData();
  };

  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "item",
      header: "Unowned Item",
      render: (row) => (
        <div>
          <div className="font-medium text-[#0F172A]">{row.item_name}</div>
          <div className="text-xs text-[#64748B]">{row.category}</div>
        </div>
      ),
    },
    {
      key: "value",
      header: "Current Value",
      render: (row) => (
        <span className="font-mono text-xs">{row.current_value}</span>
      ),
    },
    {
      key: "assign",
      header: "Assign Primary Owner",
      align: "right",
      render: (row) => (
        <select
          aria-label={`Assign owner for ${row.item_name}`}
          defaultValue=""
          onChange={(e) => void handleQuickAssign(row, e.target.value)}
          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#0F172A]"
        >
          <option value="" disabled>
            Select owner...
          </option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name} ({u.role})
            </option>
          ))}
        </select>
      ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · UNOWNED"
      title="Unowned Items Queue"
      subtitle="Items without an active primary owner that require assignment."
      requireAdmin
    >
      <Module1AdminNav active="unowned" />

      <div className="space-y-4">
        {error && <AlertMessage variant="error" message={error} />}
        {notice && <AlertMessage variant="success" message={notice} />}

        <DataTable
          columns={columns}
          rows={items}
          rowKey={(row) => row.id}
          loading={loading}
          emptyTitle="All items have an active owner"
          emptyDescription="There are no unowned items in this college."
        />
      </div>
    </DashboardShell>
  );
}
