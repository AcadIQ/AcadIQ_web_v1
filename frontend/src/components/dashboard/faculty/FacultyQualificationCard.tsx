"use client";

import { useState } from "react";
import { ChevronDown, GraduationCap } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import {
  FACULTY_QUALIFICATION_BANDS,
  type FacultyQualificationBand,
  type QualificationBandStatus,
} from "@/data/facultyMock";

export interface FacultyQualificationCardProps {
  bands?: FacultyQualificationBand[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const STATUS_TO_BADGE: Record<
  QualificationBandStatus,
  { tone: BadgeTone; label: string }
> = {
  growing: { tone: "growing", label: "GROWING" },
  stable: { tone: "stable", label: "STABLE" },
  declining: { tone: "declining", label: "DECLINING" },
};

const PROGRESS_BAR_CLASSES: Record<QualificationBandStatus, string> = {
  growing: "bg-gradient-to-r from-[#011F7B] to-[#154CB3]",
  stable: "bg-[#154CB3]",
  declining: "bg-red-600",
};

/**
 * Interactive Faculty Strength by Qualification Band card displaying
 * distribution bars, status badges, click-to-expand unit & detail regions,
 * and a bottom status legend.
 */
export function FacultyQualificationCard({
  bands = FACULTY_QUALIFICATION_BANDS,
  className,
}: FacultyQualificationCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const handleToggle = (id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  };

  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="Faculty Strength by Qualification Band">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
              aria-hidden="true"
            >
              <GraduationCap className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
                Faculty Strength by Qualification Band
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Institutional qualification distribution across all departments
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums shrink-0 ${CLAY_SHADOW}`}
          >
            {bands.length} bands
          </span>
        </div>

        <div
          className="hidden sm:grid sm:grid-cols-12 items-center gap-4 px-5 py-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC]/80 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]"
          aria-hidden="true"
        >
          <div className="sm:col-span-5">QUALIFICATION BAND</div>
          <div className="sm:col-span-4">SHARE</div>
          <div className="sm:col-span-3 text-right">STATUS</div>
        </div>

        <div className="divide-y divide-[#E2E8F0]" role="list">
          {bands.map((band) => {
            const isSelected = selectedId === band.id;
            const panelId = `faculty-band-detail-${band.id}`;
            const clampedPct = Math.max(0, Math.min(100, band.sharePct));
            const badgeMeta = STATUS_TO_BADGE[band.status];

            return (
              <div key={band.id} role="listitem">
                <button
                  type="button"
                  aria-expanded={isSelected}
                  aria-controls={panelId}
                  onClick={() => handleToggle(band.id)}
                  className={[
                    "w-full px-5 py-3.5 text-left transition-colors",
                    "grid grid-cols-1 sm:grid-cols-12 items-center gap-3 sm:gap-4",
                    "hover:bg-[#F8FAFC]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#154CB3]",
                    isSelected ? "bg-[#154CB3]/[0.04]" : "bg-transparent",
                  ].join(" ")}
                >
                  <div className="sm:col-span-5 flex items-center gap-3 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center rounded-lg border border-[#154CB3]/20 bg-[#FFFFFF] px-2.5 py-1 font-mono text-xs font-semibold text-[#011F7B] shrink-0 ${CLAY_SHADOW}`}
                    >
                      {band.code}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#0F172A] leading-snug truncate">
                        {band.label}
                      </div>
                      <div className="text-xs text-[#64748B] tabular-nums">
                        {band.count} faculty
                      </div>
                    </div>
                  </div>

                  <div className="sm:col-span-4 flex items-center gap-3 w-full">
                    <div
                      className="h-2.5 flex-1 rounded-full bg-[#E2E8F0]/75 overflow-hidden"
                      aria-hidden="true"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-500 ease-out ${PROGRESS_BAR_CLASSES[band.status]}`}
                        style={{ width: `${clampedPct}%` }}
                      />
                    </div>
                    <span className="font-mono text-sm font-bold text-[#011F7B] tabular-nums w-10 text-right shrink-0">
                      {band.sharePct}%
                    </span>
                  </div>

                  <div className="sm:col-span-3 flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <StatusBadge
                      status={badgeMeta.tone}
                      label={badgeMeta.label}
                    />
                    <ChevronDown
                      aria-hidden="true"
                      className={[
                        "h-4 w-4 shrink-0 transition-transform duration-200",
                        isSelected
                          ? "rotate-180 text-[#154CB3]"
                          : "text-[#64748B]",
                      ].join(" ")}
                    />
                  </div>
                </button>

                {isSelected && (
                  <div
                    id={panelId}
                    role="region"
                    aria-label={`${band.label} details`}
                    className="bg-[#F8FAFC]/90 border-t border-[#E2E8F0] px-5 py-3.5"
                  >
                    <dl className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                          Headcount
                        </dt>
                        <dd className="mt-1 font-mono text-xs font-semibold text-[#011F7B] tabular-nums">
                          {band.count} ({band.sharePct}%)
                        </dd>
                      </div>

                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                          Owning Unit
                        </dt>
                        <dd className="mt-1 text-xs font-medium text-[#0F172A] leading-snug">
                          {band.owningUnit}
                        </dd>
                      </div>

                      <div>
                        <dt className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#64748B]">
                          Institutional Note
                        </dt>
                        <dd className="mt-1 text-xs text-[#64748B] leading-snug">
                          {band.detail}
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="mt-auto border-t border-[#E2E8F0] bg-[#F8FAFC]/70 px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full bg-[#154CB3] shrink-0"
                aria-hidden="true"
              />
              <span>Growing / Stable</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-2 w-2 rounded-full bg-red-600 shrink-0"
                aria-hidden="true"
              />
              <span>Declining / Watch</span>
            </span>
          </div>
          <span className="text-[11px] font-medium text-[#64748B]">
            Click any band to inspect owning unit &amp; compliance note
          </span>
        </div>
      </section>
    </Card>
  );
}

export default FacultyQualificationCard;
