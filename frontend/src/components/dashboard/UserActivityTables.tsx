import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { OwnershipItemRecord, SignInEventRecord } from "@/lib/api/module1";

/** Name, code and framework of an item, as shown in the first column of item tables. */
export function ItemCell({ item }: { item: OwnershipItemRecord }) {
  return (
    <div>
      <div className="font-medium text-[#0F172A]">{item.title}</div>
      <div className="text-xs text-[#64748B]">
        {item.code} · {item.framework}
      </div>
    </div>
  );
}

export function OwnedItemsTable({
  items,
  userId,
  loading,
  emptyMessage,
}: {
  items: OwnershipItemRecord[];
  userId: string;
  loading: boolean;
  emptyMessage: string;
}) {
  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    { key: "item", header: "Item", render: (row) => <ItemCell item={row} /> },
    {
      key: "role",
      header: "Responsibility",
      render: (row) => (row.owner_id === userId ? "Primary Owner" : "Deputy"),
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

  return (
    <DataTable
      caption="Assigned items"
      columns={columns}
      rows={items}
      rowKey={(row) => row.id}
      loading={loading}
      emptyMessage={emptyMessage}
    />
  );
}

const SIGN_IN_RESULTS: Record<
  SignInEventRecord["result"],
  { status: "on_track" | "watch" | "at_risk"; label: string }
> = {
  success: { status: "on_track", label: "Signed in" },
  delayed: { status: "watch", label: "Blocked for a while" },
  failure: { status: "at_risk", label: "Failed" },
};

const SIGN_IN_COLUMNS: DataTableColumn<SignInEventRecord>[] = [
  {
    key: "at",
    header: "Time",
    render: (row) => new Date(row.at).toLocaleString(),
  },
  { key: "ip", header: "IP Address", render: (row) => row.ip || "—" },
  {
    key: "method",
    header: "Method",
    render: (row) => (row.method === "password" ? "Password" : "One-time link"),
  },
  {
    key: "result",
    header: "Outcome",
    render: (row) => (
      <StatusBadge
        status={SIGN_IN_RESULTS[row.result].status}
        label={SIGN_IN_RESULTS[row.result].label}
      />
    ),
  },
];

export function RecentSignInsTable({
  signIns,
  loading,
}: {
  signIns: SignInEventRecord[];
  loading: boolean;
}) {
  return (
    <DataTable
      caption="Recent sign-ins"
      columns={SIGN_IN_COLUMNS}
      rows={signIns}
      rowKey={(row) => row.id}
      loading={loading}
      emptyMessage="No recent sign-ins."
    />
  );
}
