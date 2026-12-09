"use client";

import { useState } from "react";
import { DOMAIN_OWNERS } from "@/data/acadiqData";
import { Calculator, Lock, CheckCircle2, Send } from "lucide-react";

export default function EffortAndGovernance() {
  const [frameworks, setFrameworks] = useState<number>(3);
  const [overlapPercent, setOverlapPercent] = useState<number>(60);
  const [overhead, setOverhead] = useState<number>(0.25);

  // Pilot form state (frontend-only preview)
  const [institution, setInstitution] = useState("");
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const s = overlapPercent / 100;
  const k = frameworks;
  const v = overhead;
  const breakEven = v / (k - 1);
  const reduction = 1 - (1 + v) / (1 + s * (k - 1));
  const reductionPct = (reduction * 100).toFixed(1);
  const breakEvenPct = (breakEven * 100).toFixed(1);

  const handlePilotSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!institution.trim() || !email.trim()) return;
    setSubmitted(true);
  };

  return (
    <>
      <section
        id="impact"
        className="border-t border-slate-200 bg-white py-20 sm:py-24"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-12 lg:grid-cols-12">
            {/* Effort Model Calculator */}
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
                <Calculator className="h-3.5 w-3.5" />
                Analytical Effort Model
              </div>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
                Quantify effort reduction across reporting cycles
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Collection tasks drop as more frameworks draw on shared atomic
                elements—and consistency plus traceable evidence apply at{" "}
                <em>every</em> overlap level, even near the break-even point.
              </p>

              <div className="mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-6 space-y-5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-4">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Net Effort Reduction (R)
                    </div>
                    <div
                      className={`mt-1 font-mono text-4xl font-bold tabular-nums ${
                        reduction > 0 ? "text-emerald-700" : "text-amber-700"
                      }`}
                    >
                      {reduction > 0 ? `${reductionPct}%` : `${reductionPct}%`}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-slate-500">
                      Break-even overlap
                    </div>
                    <div className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                      {breakEvenPct}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s > breakEven
                        ? "Above break-even (net savings)"
                        : "Consistency & lineage value"}
                    </div>
                  </div>
                </div>

                {/* Controls */}
                <div className="space-y-4 text-xs">
                  <div>
                    <div className="flex justify-between font-semibold text-slate-800">
                      <span>Frameworks sharing elements (k)</span>
                      <span className="font-mono">{frameworks} frameworks</span>
                    </div>
                    <div className="mt-2 grid grid-cols-4 gap-2">
                      {[2, 3, 4, 5].map((num) => (
                        <button
                          key={num}
                          type="button"
                          onClick={() => setFrameworks(num)}
                          className={`rounded-lg py-1.5 font-mono font-semibold transition-colors ${
                            frameworks === num
                              ? "bg-slate-900 text-white"
                              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          k = {num}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between font-semibold text-slate-800">
                      <span>Shared element overlap (s)</span>
                      <span className="font-mono tabular-nums">
                        {overlapPercent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={5}
                      value={overlapPercent}
                      onChange={(e) =>
                        setOverlapPercent(Number(e.target.value))
                      }
                      aria-label="Shared element overlap percentage"
                      className="mt-2 w-full accent-blue-600"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between font-semibold text-slate-800">
                      <span>Validation & approval overhead (v)</span>
                      <span className="font-mono tabular-nums">
                        {overhead.toFixed(2)} tasks/element
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={0.5}
                      step={0.05}
                      value={overhead}
                      onChange={(e) => setOverhead(Number(e.target.value))}
                      aria-label="Validation overhead"
                      className="mt-2 w-full accent-blue-600"
                    />
                  </div>
                </div>

                <div className="rounded-xl bg-white px-4 py-3 font-mono text-[11px] text-slate-600 border border-slate-200">
                  Formula: R = 1 - (1 + v) / (1 + s(k - 1)) • Saving positive
                  when s &gt; v / (k - 1)
                </div>
              </div>
            </div>

            {/* Ownership & DPDP Governance */}
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-800">
                <Lock className="h-3.5 w-3.5" />
                Accountability & DPDP Act 2023 Readiness
              </div>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-slate-900">
                One accountable owner per data domain
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Only the designated domain owner can promote an element to{" "}
                <span className="font-semibold text-slate-900">Verified</span>.
                Forms request only required fields, sensitive indicators pass
                aggregates rather than student PII, and all access is logged.
              </p>

              <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Data Domain</th>
                      <th className="px-4 py-3">Accountable Owner</th>
                      <th className="px-4 py-3">Primary Channel</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {DOMAIN_OWNERS.map((item) => (
                      <tr key={item.domain} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold text-slate-900">
                          {item.domain}
                        </td>
                        <td className="px-4 py-2.5 text-blue-700 font-medium">
                          {item.owner}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500">
                          {item.channel}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pilot CTA Section */}
      <section
        id="pilot"
        className="border-t border-slate-200 bg-slate-900 py-20 text-white"
      >
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <span className="inline-block rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-300">
            Phase 1 • Institutional Frontend & Dashboard Preview Ready
          </span>
          <h2 className="mt-4 text-3xl font-bold tracking-tight sm:text-4xl">
            Unify NAAC, NIRF, AQAR, and ESG reporting on a single verified
            baseline
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-300">
            Built for both single-campus affiliated colleges and multi-campus
            universities. Connect your institutional pilot to preview live
            dashboards as modules roll out.
          </p>

          {submitted ? (
            <div className="mx-auto mt-8 flex max-w-md items-center justify-center gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-5 py-4 text-sm text-emerald-200">
              <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" />
              <span>
                Pilot request noted for <strong>{institution}</strong> (
                {email}). Frontend preview mode active.
              </span>
            </div>
          ) : (
            <form
              onSubmit={handlePilotSubmit}
              className="mx-auto mt-8 flex max-w-xl flex-col gap-3 sm:flex-row"
            >
              <input
                type="text"
                required
                placeholder="Institution / University name"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <input
                type="email"
                required
                placeholder="IQAC / Nodal email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 px-4 py-3 text-sm text-white placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 cursor-pointer"
              >
                Join Pilot
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      </section>
    </>
  );
}
