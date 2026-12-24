"use client";

import { useState } from "react";
import { ArrowRightLeft } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { ItemCell } from "@/components/dashboard/UserActivityTables";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import {
  executeHandoverModule1,
  listOwnershipItemsModule1,
  previewHandoverModule1,
  type HandoverPreviewResult,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";
import { isAssignableRole } from "@/lib/roles";
import { useApiResource } from "@/lib/session/useApiResource";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";

const loadMatrix = () => listOwnershipItemsModule1();

const previewColumns = (
  leavingUserId: string,
): DataTableColumn<OwnershipItemRecord>[] => [
  { key: "item", header: "Item", render: (row) => <ItemCell item={row} /> },
  {
    key: "role",
    header: "Current Role",
    render: (row) =>
      row.owner_id === leavingUserId
        ? "Primary Owner"
        : row.deputy_id === leavingUserId
          ? "Deputy"
          : // The API leaves out the names of disabled people.
            "—",
  },
  {
    key: "tasks",
    header: "Open Tasks",
    render: (row) => String(row.open_tasks),
  },
];

function HandoverContent() {
  const matrix = useApiResource(loadMatrix, "Unable to load people.");
  const handleAuthError = useAuthErrorHandler();
  const [fromUserId, setFromUserId] = useState("");
  const [toUserId, setToUserId] = useState("");
  const [preview, setPreview] = useState<HandoverPreviewResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<RequestFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const people = matrix.data?.users ?? [];
  const successors = people.filter(
    (u) => u.active && isAssignableRole(u.role) && u.id !== fromUserId,
  );

  const handlePreview = async () => {
    setActionError(null);
    setNotice(null);
    setLoadingPreview(true);
    const res = await previewHandoverModule1(fromUserId, toUserId);
    if (handleAuthError(res)) return;
    setLoadingPreview(false);
    if (!res.ok || !res.data) {
      setActionError(toRequestFailure(res, "Unable to preview hand-over."));
      return;
    }
    setPreview(res.data);
  };

  const handleExecute = async () => {
    setSubmitting(true);
    setActionError(null);
    const res = await executeHandoverModule1({
      leavingUserId: fromUserId,
      successorUserId: toUserId,
    });
    if (handleAuthError(res)) return;
    setSubmitting(false);
    setConfirmOpen(false);
    if (!res.ok || !res.data) {
      setActionError(
        toRequestFailure(res, "Hand-over failed. No items were moved."),
      );
      return;
    }
    setNotice(`Hand-over complete. Moved ${res.data.movedItems} item(s).`);
    setPreview(null);
  };

  return (
      <div className="space-y-5">
        {matrix.failure && (
          <ErrorBanner {...matrix.failure} onRetry={() => void matrix.reload()} />
        )}
        {actionError && <AlertMessage tone="error" {...actionError} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="text-xs font-semibold text-[#0F172A]">
              <span className="block mb-1.5">Leaving User (From)</span>
              <select
                aria-label="Leaving user"
                value={fromUserId}
                disabled={loadingPreview}
                onChange={(e) => {
                  setFromUserId(e.target.value);
                  if (e.target.value === toUserId) setToUserId("");
                  setPreview(null);
                }}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
              >
                <option value="">Select user...</option>
                {people.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} ({u.email}){u.active ? "" : " - disabled"}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-[#0F172A]">
              <span className="block mb-1.5">Successor (To)</span>
              <select
                aria-label="Successor user"
                value={toUserId}
                disabled={loadingPreview}
                onChange={(e) => {
                  setToUserId(e.target.value);
                  setPreview(null);
                }}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
              >
                <option value="">Select successor...</option>
                {successors.map((u) => (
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
              Preview: {preview.total_items} item(s) · {preview.total_open_tasks}{" "}
              open task(s)
            </div>
            <DataTable
              caption="Hand-over preview items"
              columns={previewColumns(preview.leaving_user_id)}
              rows={preview.items}
              rowKey={(row) => row.id}
              emptyMessage="The selected user has no assigned primary or deputy items."
            />
          </div>
        )}

        <ConfirmDialog
          open={confirmOpen}
          title="Execute atomic hand-over?"
          description={
            preview
              ? `Transfer all ${preview.total_items} item(s) and ${preview.total_open_tasks} open task(s) from ${preview.leaving_user_name} to ${preview.successor_user_name}? All items transfer together or none do.`
              : ""
          }
          confirmLabel="Execute Hand-Over"
          busy={submitting}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => void handleExecute()}
        />
      </div>
  );
}

export default function HandoverPage() {
  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · HAND-OVER"
      title="Atomic Ownership Hand-Over"
      subtitle="Move all items and open tasks from a person who is leaving to someone else in one step."
      requireAdmin
    >
      <Module1AdminNav active="handover" />
      <HandoverContent />
    </DashboardShell>
  );
}
