"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, Save, Shield } from "lucide-react";
import { ItemCell } from "@/components/dashboard/UserActivityTables";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { StatusBadge } from "@/components/ui/StatusBadge";
import {
  listRoleWorkspaceItemsModule1,
  saveItemValueModule1,
  verifyItemValueModule1,
  type OwnershipItemRecord,
} from "@/lib/api/module1";
import { toRequestFailure, type RequestFailure } from "@/lib/api/request";
import { getRoleLabel } from "@/lib/roles";
import { useDashboardSession } from "@/lib/session/sessionContext";
import { useApiResource } from "@/lib/session/useApiResource";
import { useAuthErrorHandler } from "@/lib/session/useAuthErrorHandler";
import { useSessionDraft } from "@/lib/session/useSessionDraft";

const MAX_VALUE_LENGTH = 500;
const MAX_EVIDENCE_LENGTH = 2000;

type ItemDraft = { value: string; evidence: string };
type ItemDrafts = Record<string, ItemDraft>;
const NO_DRAFTS: ItemDrafts = {};

const FIELD_CLASS =
  "rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20 disabled:bg-[#F8FAFC]";
const BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-xl bg-[#011F7B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:cursor-not-allowed disabled:opacity-50";

export function WorkspaceContent() {
  const session = useDashboardSession();
  const items = useApiResource(
    listRoleWorkspaceItemsModule1,
    "Unable to load items.",
  );
  const handleAuthError = useAuthErrorHandler();
  const [actionError, setActionError] = useState<RequestFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const { draft, setDraft, clearDraftKey, restoredFromDraft } =
    useSessionDraft<ItemDrafts>(session.me?.user_id, "workspace_items", NO_DRAFTS);

  const role = session.role ?? "viewer";
  const isAdmin = role === "admin";
  const canEdit = isAdmin || role === "owner";
  const canVerify = isAdmin || role === "reviewer";

  const getValues = (item: OwnershipItemRecord): ItemDraft =>
    draft[item.id] ?? { value: item.value_text, evidence: item.evidence_note };
  const hasChanges = (item: OwnershipItemRecord) => {
    const { value, evidence } = getValues(item);
    return value !== item.value_text || evidence !== item.evidence_note;
  };
  const editItem = (item: OwnershipItemRecord, change: Partial<ItemDraft>) =>
    setDraft((prev) => ({
      ...prev,
      [item.id]: {
        ...(prev[item.id] ?? {
          value: item.value_text,
          evidence: item.evidence_note,
        }),
        ...change,
      },
    }));

  const runItemAction = async (
    item: OwnershipItemRecord,
    action: () => ReturnType<typeof verifyItemValueModule1>,
    messages: { done: string; failed: string },
    onDone?: () => void,
  ) => {
    setActionError(null);
    setNotice(null);
    setBusyItemId(item.id);
    const res = await action();
    if (handleAuthError(res)) return;
    setBusyItemId(null);
    const updated = res.data;
    if (!res.ok || !updated) {
      // The typed text stays in the draft, so nothing is lost.
      setActionError(toRequestFailure(res, messages.failed));
      // Someone saved a newer value: show it, so it can be checked first.
      if (res.errorCode === "value_changed") void items.reload();
      return;
    }
    items.setData(
      (prev) => prev?.map((row) => (row.id === updated.id ? updated : row)) ?? prev,
    );
    onDone?.();
    setNotice(messages.done);
  };

  const handleSave = (item: OwnershipItemRecord) => {
    const { value, evidence } = getValues(item);
    if (!value.trim()) {
      setNotice(null);
      setActionError({ message: `Enter a value for "${item.title}" before saving.` });
      return;
    }
    void runItemAction(
      item,
      () => saveItemValueModule1(item.id, value, evidence),
      { done: `Saved "${item.title}".`, failed: "Unable to save value." },
      () => clearDraftKey(item.id),
    );
  };

  const handleVerify = (item: OwnershipItemRecord) =>
    void runItemAction(item, () => verifyItemValueModule1(item.id, item.last_edited_at), {
      done: `Verified "${item.title}".`,
      failed: "Unable to verify value.",
    });

  const columns: DataTableColumn<OwnershipItemRecord>[] = [
    {
      key: "item",
      header: "Item",
      render: (row) => (
        <>
          <ItemCell item={row} />
          <div className="text-xs text-[#64748B]">
            {row.owner_id || row.deputy_id
              ? `Owner: ${row.owner_name ?? "None"} · End date: ${row.end_date ?? "Ongoing"}`
              : "No owner"}
          </div>
        </>
      ),
    },
    {
      key: "value",
      header: "Current Value",
      render: (row) => (
        <div className="flex items-center gap-1.5">
          {canEdit ? (
            <input
              type="text"
              aria-label={`Value for ${row.title}`}
              value={getValues(row).value}
              maxLength={MAX_VALUE_LENGTH}
              disabled={busyItemId === row.id}
              onChange={(e) => editItem(row, { value: e.target.value })}
              className={`w-36 ${FIELD_CLASS}`}
            />
          ) : (
            <span className="font-mono text-sm text-[#0F172A]">
              {row.value_text || "—"}
            </span>
          )}
          {row.unit && <span className="text-[#64748B]">{row.unit}</span>}
        </div>
      ),
    },
    {
      key: "evidence",
      header: "Evidence Note",
      render: (row) =>
        canEdit ? (
          <textarea
            aria-label={`Evidence note for ${row.title}`}
            value={getValues(row).evidence}
            rows={2}
            maxLength={MAX_EVIDENCE_LENGTH}
            disabled={busyItemId === row.id}
            onChange={(e) => editItem(row, { evidence: e.target.value })}
            className={`w-56 ${FIELD_CLASS}`}
          />
        ) : (
          <span className="text-[#0F172A]">{row.evidence_note || "—"}</span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.verified ? "on_track" : "watch"}
          label={row.verified ? "verified" : row.value_text ? "pending" : "no value"}
        />
      ),
    },
    {
      key: "actions",
      header: "Action",
      align: "right",
      render: (row) => {
        const isChanged = hasChanges(row);
        const showVerify = canVerify && Boolean(row.value_text) && !row.verified;
        if (!canEdit && !showVerify) {
          return (
            <span className="text-xs text-[#64748B]">
              {canVerify ? "Nothing to verify" : "Read-only"}
            </span>
          );
        }
        return (
          <div className="inline-flex flex-wrap items-center justify-end gap-2">
            {canEdit && (
              <button
                type="button"
                aria-label={`Save ${row.title}`}
                disabled={busyItemId !== null || !isChanged}
                onClick={() => handleSave(row)}
                className={BUTTON_CLASS}
              >
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                Save
              </button>
            )}
            {showVerify && (
              <button
                type="button"
                aria-label={`Verify ${row.title}`}
                disabled={busyItemId !== null || isChanged}
                title={isChanged ? "Save your changes first" : undefined}
                onClick={() => handleVerify(row)}
                className={BUTTON_CLASS}
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Verify
              </button>
            )}
          </div>
        );
      },
    },
  ];

  return (
      <div className="space-y-5">
        {isAdmin && <Module1AdminNav active="values" />}

        {restoredFromDraft && (
          <AlertMessage
            tone="info"
            title="Unsaved changes restored"
            message="We put back the changes you had not saved. Select Save to keep them."
          />
        )}

        {items.failure && (
          <ErrorBanner {...items.failure} onRetry={() => void items.reload()} />
        )}
        {actionError && <AlertMessage tone="error" {...actionError} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#011F7B]/5 text-[#011F7B]">
              <Shield className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#0F172A]">
                Signed in as {session.me?.full_name || session.email} ({getRoleLabel(role)})
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                {isAdmin &&
                  "You can edit and verify any item, including your own."}
                {role === "owner" &&
                  "You can edit the items assigned to you until their end date."}
                {role === "reviewer" &&
                  "You can verify saved values, except ones you edited last."}
                {role === "viewer" &&
                  "Viewers have read-only access to published institutional metrics."}
                {role === "guest" &&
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

        {(items.data || items.loading) && (
          <DataTable
            caption="Workspace items"
            columns={columns}
            rows={items.data ?? []}
            rowKey={(row) => row.id}
            loading={items.loading}
            emptyMessage={
              role === "owner"
                ? "You have no items right now. An administrator can assign one to you."
                : "There are no items yet."
            }
          />
        )}
      </div>
  );
}
