"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { UserPlus } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { Module1AdminNav } from "@/components/dashboard/admin/Module1AdminNav";
import { AlertMessage } from "@/components/ui/AlertMessage";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FormField } from "@/components/ui/FormField";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { MODULE1_DEFAULTS } from "@/config/module1Defaults";
import {
  createGuestModule1,
  listGuestsModule1,
  listPublishedYearsModule1,
  revokeGuestModule1,
  type GuestGrantRecord,
} from "@/lib/api/module1";
import { useRequireSession } from "@/lib/session/useRequireSession";

export default function GuestAccessPage() {
  const session = useRequireSession({ requireAdmin: true });
  const [guests, setGuests] = useState<GuestGrantRecord[]>([]);
  const [years, setYears] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [publishedYear, setPublishedYear] = useState("");
  const [expiresInDays, setExpiresInDays] = useState<number>(
    MODULE1_DEFAULTS.guestDefaultDays
  );
  const [submitting, setSubmitting] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<GuestGrantRecord | null>(null);

  const loadData = useCallback(async () => {
    if (session.status !== "authenticated") return;
    setLoading(true);
    setError(null);
    const [guestsRes, yearsRes] = await Promise.all([
      listGuestsModule1(),
      listPublishedYearsModule1(),
    ]);
    setLoading(false);
    if (!guestsRes.ok || !guestsRes.data) {
      setError(guestsRes.error ?? "Unable to load guest grants.");
      return;
    }
    setGuests(guestsRes.data);
    if (yearsRes.ok && yearsRes.data) {
      setYears(yearsRes.data);
      if (!publishedYear && yearsRes.data.length > 0) {
        setPublishedYear(yearsRes.data[0]);
      }
    }
  }, [session.status, publishedYear]);

  useEffect(() => {
    if (session.status !== "authenticated") return;
    let cancelled = false;
    void (async () => {
      const [guestsRes, yearsRes] = await Promise.all([
        listGuestsModule1(),
        listPublishedYearsModule1(),
      ]);
      if (cancelled) return;
      setLoading(false);
      if (!guestsRes.ok || !guestsRes.data) {
        setError(guestsRes.error ?? "Unable to load guest grants.");
        return;
      }
      setGuests(guestsRes.data);
      if (yearsRes.ok && yearsRes.data) {
        setYears(yearsRes.data);
        setPublishedYear((prev) => prev || yearsRes.data![0] || "");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [session.status]);

  const handleCreateGuest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (
      expiresInDays < 1 ||
      expiresInDays > MODULE1_DEFAULTS.guestMaxDays
    ) {
      setError(
        `Guest access duration must be between 1 and ${MODULE1_DEFAULTS.guestMaxDays} days.`
      );
      return;
    }

    setSubmitting(true);
    const res = await createGuestModule1({
      full_name: fullName.trim(),
      email: email.trim(),
      published_year: publishedYear,
      expires_in_days: expiresInDays,
    });
    setSubmitting(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to create guest access.");
      return;
    }
    setFullName("");
    setEmail("");
    setExpiresInDays(MODULE1_DEFAULTS.guestDefaultDays);
    setNotice(
      `Created guest access for ${res.data.email} (${res.data.published_year}).`
    );
    await loadData();
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    const res = await revokeGuestModule1(target.user_id);
    if (!res.ok) {
      setError(res.error ?? "Unable to revoke guest access.");
      return;
    }
    setNotice(`Ended guest access early for ${target.email}.`);
    await loadData();
  };

  const columns: DataTableColumn<GuestGrantRecord>[] = [
    {
      key: "guest",
      header: "Guest",
      render: (row) => (
        <div>
          <div className="font-medium text-[#0F172A]">{row.full_name}</div>
          <div className="text-xs text-[#64748B]">{row.email}</div>
        </div>
      ),
    },
    {
      key: "year",
      header: "Published Year",
      render: (row) => row.published_year,
    },
    {
      key: "expires",
      header: "Expires At",
      render: (row) => new Date(row.expires_at).toLocaleDateString(),
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.active && !row.expired ? "on_track" : "at_risk"}
          label={row.expired ? "Expired" : row.active ? "Active" : "Ended"}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (row) =>
        row.active && !row.expired ? (
          <button
            type="button"
            onClick={() => setRevokeTarget(row)}
            className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
          >
            End access early
          </button>
        ) : (
          <span className="text-xs text-[#64748B]">Ended</span>
        ),
    },
  ];

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="ADMINISTRATION · GUEST ACCESS"
      title="Guest Access Grants"
      subtitle={`Grant read-only access to one published year (${MODULE1_DEFAULTS.guestDefaultDays} days default, ${MODULE1_DEFAULTS.guestMaxDays} days maximum).`}
      requireAdmin
    >
      <Module1AdminNav active="guests" />

      <div className="space-y-6">
        {error && <AlertMessage tone="error" message={error} />}
        {notice && <AlertMessage tone="success" message={notice} />}

        <form
          onSubmit={handleCreateGuest}
          className="rounded-2xl border border-[#E2E8F0] bg-white p-6 space-y-4"
        >
          <h2 className="text-sm font-bold text-[#0F172A]">
            Create Guest Access
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <FormField id="guest-name" label="Full Name" required>
              <input
                id="guest-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Dr. Peer Reviewer"
                className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="guest-email" label="Guest Email" required>
              <input
                id="guest-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="assessor@naac.gov.in"
                className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
              />
            </FormField>

            <FormField id="guest-year" label="Published Year" required>
              <select
                id="guest-year"
                required
                value={publishedYear}
                onChange={(e) => setPublishedYear(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </FormField>

            <FormField
              id="guest-expiry"
              label="Duration (Days)"
              hint={`Default ${MODULE1_DEFAULTS.guestDefaultDays}d · Max ${MODULE1_DEFAULTS.guestMaxDays}d`}
              required
            >
              <input
                id="guest-expiry"
                type="number"
                required
                min={1}
                max={MODULE1_DEFAULTS.guestMaxDays}
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(Number(e.target.value))}
                className="w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm"
              />
            </FormField>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-xl bg-[#011F7B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#154CB3] disabled:opacity-50"
          >
            <UserPlus className="h-3.5 w-3.5 text-[#FFBA09]" aria-hidden="true" />
            {submitting ? "Creating..." : "Grant Guest Access"}
          </button>
        </form>

        <DataTable
          caption="Guest access grants"
          columns={columns}
          rows={guests}
          rowKey={(row) => row.id}
          loading={loading}
          emptyMessage="Guest access grants for published years will appear here."
        />

        <ConfirmDialog
          open={Boolean(revokeTarget)}
          title="End guest access early?"
          description={
            revokeTarget
              ? `Immediately revoke read-only access for ${revokeTarget.email} (${revokeTarget.published_year})?`
              : ""
          }
          confirmLabel="End access early"
          tone="danger"
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => void handleConfirmRevoke()}
        />
      </div>
    </DashboardShell>
  );
}
