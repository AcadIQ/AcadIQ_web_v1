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

function defaultExpiryDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + MODULE1_DEFAULTS.guestAccess.defaultDays);
  return d.toISOString().slice(0, 10);
}

function maxExpiryDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + MODULE1_DEFAULTS.guestAccess.maxDays);
  return d.toISOString().slice(0, 10);
}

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
  const [expiresOn, setExpiresOn] = useState(defaultExpiryDate);
  const [submitting, setSubmitting] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState<GuestGrantRecord | null>(null);

  const loadData = useCallback(async () => {
    if (session.status !== "authenticated" || !session.accessToken) return;
    setLoading(true);
    setError(null);
    const [guestsRes, yearsRes] = await Promise.all([
      listGuestsModule1(session.accessToken),
      listPublishedYearsModule1(session.accessToken),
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
  }, [session.status, session.accessToken, publishedYear]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateGuest = async (e: FormEvent) => {
    e.preventDefault();
    if (!session.accessToken) return;
    setError(null);
    setNotice(null);

    const today = new Date().toISOString().slice(0, 10);
    const maxDate = maxExpiryDate();
    if (expiresOn < today || expiresOn > maxDate) {
      setError(
        `Guest access expiry must be between today and ${MODULE1_DEFAULTS.guestAccess.maxDays} days from today (${maxDate}).`
      );
      return;
    }

    setSubmitting(true);
    const res = await createGuestModule1(session.accessToken, {
      full_name: fullName.trim(),
      email: email.trim(),
      published_year: publishedYear,
      expires_on: expiresOn,
    });
    setSubmitting(false);
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to create guest access.");
      return;
    }
    setFullName("");
    setEmail("");
    setExpiresOn(defaultExpiryDate());
    setNotice(
      `Created guest access for ${res.data.email} (${res.data.published_year}, expires ${res.data.expires_on}).`
    );
    await loadData();
  };

  const handleConfirmRevoke = async () => {
    if (!session.accessToken || !revokeTarget) return;
    const target = revokeTarget;
    setRevokeTarget(null);
    const res = await revokeGuestModule1(session.accessToken, target.id);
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
      header: "Expires On",
      render: (row) => row.expires_on,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <StatusBadge
          status={row.status === "active" ? "on_track" : "at_risk"}
          label={row.status}
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      render: (row) =>
        row.status === "active" ? (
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
      subtitle={`Grant read-only access to one published year (${MODULE1_DEFAULTS.guestAccess.defaultDays} days default, ${MODULE1_DEFAULTS.guestAccess.maxDays} days maximum).`}
      requireAdmin
    >
      <Module1AdminNav active="guests" />

      <div className="space-y-6">
        {error && <AlertMessage variant="error" message={error} />}
        {notice && <AlertMessage variant="success" message={notice} />}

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
              label="Expires On"
              hint={`Default ${MODULE1_DEFAULTS.guestAccess.defaultDays}d · Max ${MODULE1_DEFAULTS.guestAccess.maxDays}d`}
              required
            >
              <input
                id="guest-expiry"
                type="date"
                required
                min={new Date().toISOString().slice(0, 10)}
                max={maxExpiryDate()}
                value={expiresOn}
                onChange={(e) => setExpiresOn(e.target.value)}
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
          columns={columns}
          rows={guests}
          rowKey={(row) => row.id}
          loading={loading}
          emptyTitle="No guest grants"
          emptyDescription="Guest access grants for published years will appear here."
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
          destructive
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => void handleConfirmRevoke()}
        />
      </div>
    </DashboardShell>
  );
}
