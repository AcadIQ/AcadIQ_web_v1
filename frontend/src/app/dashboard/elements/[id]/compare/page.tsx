"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Minus, RefreshCw } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { AlertMessage } from "@/components/ui/AlertMessage";
import {
  compareAttributeVersionsModule2,
  getAttributeDetailModule2,
  isModule2MockAvailable,
  type AttributeRecord,
  type VersionComparisonResult,
} from "@/lib/api/module2";
import { useRequireSession } from "@/lib/session/useRequireSession";

function CompareVersionsContent() {
  const params = useParams<{ id: string }>();
  const attrId = params?.id ?? "";
  const session = useRequireSession({ allowedRoles: ["admin", "owner"] });
  const mockAvailable = isModule2MockAvailable();

  const [attr, setAttr] = useState<AttributeRecord | null>(null);
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(2);
  const [comparison, setComparison] = useState<VersionComparisonResult | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session.status !== "authenticated" || !attrId) return;
    let cancelled = false;
    void (async () => {
      if (!mockAvailable) {
        setLoading(false);
        return;
      }
      const detailRes = await getAttributeDetailModule2(attrId);
      if (cancelled) return;
      if (!detailRes.ok || !detailRes.data) {
        setLoading(false);
        setError(detailRes.error ?? "Unable to load attribute.");
        return;
      }
      const record = detailRes.data;
      setAttr(record);
      const latest = record.versions[record.versions.length - 1]?.version ?? 1;
      const prev = Math.max(1, latest - 1);
      setFromVer(prev);
      setToVer(latest);

      const cmpRes = await compareAttributeVersionsModule2(
        attrId,
        prev,
        latest
      );
      if (cancelled) return;
      setLoading(false);
      if (!cmpRes.ok || !cmpRes.data) {
        setError(cmpRes.error ?? "Unable to compare versions.");
        return;
      }
      setComparison(cmpRes.data);
    })();
    return () => {
      cancelled = true;
    };
  }, [session.status, attrId, mockAvailable]);

  const handleCompare = async (nextFrom: number, nextTo: number) => {
    setFromVer(nextFrom);
    setToVer(nextTo);
    setError(null);
    const res = await compareAttributeVersionsModule2(
      attrId,
      nextFrom,
      nextTo
    );
    if (!res.ok || !res.data) {
      setError(res.error ?? "Unable to compare versions.");
      return;
    }
    setComparison(res.data);
  };

  return (
    <DashboardShell
      activeModuleId={0}
      moduleEyebrow="MODULE 2 · COMPARE VERSIONS"
      title={attr ? `Compare Versions: ${attr.title}` : "Compare Versions"}
      subtitle="Side-by-side comparison of attribute definition versions."
      allowedRoles={["admin", "owner"]}
    >
      <div className="space-y-5">
        <Link
          href={`/dashboard/elements/${attrId}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#154CB3] hover:text-[#011F7B]"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Attribute Detail
        </Link>

        {error && <AlertMessage tone="error" message={error} />}

        {attr && (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 flex flex-wrap items-center gap-4">
            <label className="text-xs font-semibold text-[#0F172A]">
              <span className="mr-2">Base Version:</span>
              <select
                aria-label="Base version"
                value={fromVer}
                onChange={(e) =>
                  void handleCompare(Number(e.target.value), toVer)
                }
                className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                {attr.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-semibold text-[#0F172A]">
              <span className="mr-2">Target Version:</span>
              <select
                aria-label="Target version"
                value={toVer}
                onChange={(e) =>
                  void handleCompare(fromVer, Number(e.target.value))
                }
                className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
              >
                {attr.versions.map((v) => (
                  <option key={v.version} value={v.version}>
                    v{v.version}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}

        {loading ? (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-sm text-[#64748B]">
            Loading version comparison...
          </div>
        ) : comparison ? (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white overflow-x-auto">
            <table className="min-w-full divide-y divide-[#E2E8F0] text-left text-xs">
              <caption className="sr-only">
                Side-by-side comparison between definition versions
              </caption>
              <thead className="bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-[0.05em] text-[#64748B]">
                <tr>
                  <th scope="col" className="px-4 py-3">
                    Field
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    v{comparison.from_version.version}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    v{comparison.to_version.version}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {comparison.diffs.map((d) => {
                  const isChanged = d.status !== "unchanged";
                  return (
                    <tr
                      key={d.field}
                      className={isChanged ? "bg-amber-50/50" : "bg-white"}
                    >
                      <th
                        scope="row"
                        className="px-4 py-3 font-semibold text-[#0F172A]"
                      >
                        {d.label}
                      </th>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {d.status === "changed" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                            <RefreshCw className="h-3 w-3" aria-hidden="true" />
                            Changed
                          </span>
                        ) : d.status === "added" ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-900">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            Added
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-medium text-[#64748B]">
                            <Minus className="h-3 w-3" aria-hidden="true" />
                            Unchanged
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#64748B]">
                        {d.from_value || "—"}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#0F172A]">
                        {d.to_value || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </DashboardShell>
  );
}

export default function CompareVersionsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#F8FAFC] text-sm text-[#64748B]">
          Loading comparison...
        </div>
      }
    >
      <CompareVersionsContent />
    </Suspense>
  );
}
