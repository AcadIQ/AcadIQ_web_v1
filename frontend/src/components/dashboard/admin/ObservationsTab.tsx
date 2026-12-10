"use client";

import { memo, useState, type FormEvent } from "react";
import { AlertTriangle, BellRing, Check, Plus, Trash2, X } from "lucide-react";
import { Card } from "@/components/ui/Card";
import type {
  KeyObservationItem,
  ObservationSeverity,
} from "@/types/institutional";

export interface ObservationsTabProps {
  observations: KeyObservationItem[];
  onAddObservation: (item: Omit<KeyObservationItem, "id">) => void;
  onUpdateObservation: (
    id: string,
    patch: Partial<Omit<KeyObservationItem, "id">>,
  ) => void;
  onDeleteObservation: (id: string) => void;
}

const SEVERITY_PILL: Record<
  ObservationSeverity,
  { label: string; classes: string; Icon: typeof Check }
> = {
  positive: {
    label: "Verified",
    classes: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    Icon: Check,
  },
  warning: {
    label: "Watch",
    classes: "bg-[#FFBA09]/20 text-[#0F172A] border-[#FFBA09]/65",
    Icon: AlertTriangle,
  },
  critical: {
    label: "Critical",
    classes: "bg-red-50 text-red-700 border-red-200",
    Icon: X,
  },
};

/**
 * Create, edit, reclassify, and resolve Key Observations surfaced in Module 01.
 */
export const ObservationsTab = memo(function ObservationsTab({
  observations,
  onAddObservation,
  onUpdateObservation,
  onDeleteObservation,
}: ObservationsTabProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [severity, setSeverity] = useState<ObservationSeverity>("warning");
  const [tagsText, setTagsText] = useState("NAAC, NIRF");
  const [owningUnit, setOwningUnit] = useState("IQAC & Academic Affairs");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    if (!trimmedTitle || !trimmedDescription) {
      return;
    }

    const frameworkTags = tagsText
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);

    onAddObservation({
      title: trimmedTitle,
      description: trimmedDescription,
      severity,
      frameworkTags: frameworkTags.length > 0 ? frameworkTags : undefined,
      owningUnit: owningUnit.trim() || undefined,
    });

    setTitle("");
    setDescription("");
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-5">
        <Card accentColor="gold">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center gap-2.5">
            <span
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#FFBA09]/55 bg-[#FFBA09]/20 text-[#011F7B]"
              aria-hidden="true"
            >
              <Plus className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Publish New Observation
              </h2>
              <p className="text-xs text-[#64748B]">
                Appears immediately in Key Observations on `/dashboard`
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            <div>
              <label
                htmlFor="obs-new-title"
                className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Headline
              </label>
              <input
                id="obs-new-title"
                type="text"
                required
                placeholder="e.g. NIRF Median Salary audit proofs verified"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="obs-new-severity"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Severity
                </label>
                <select
                  id="obs-new-severity"
                  value={severity}
                  onChange={(e) =>
                    setSeverity(e.target.value as ObservationSeverity)
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                >
                  <option value="positive">Verified</option>
                  <option value="warning">Watch</option>
                  <option value="critical">Critical</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="obs-new-tags"
                  className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
                >
                  Framework Tags
                </label>
                <input
                  id="obs-new-tags"
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="obs-new-owner"
                className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Owning Unit
              </label>
              <input
                id="obs-new-owner"
                type="text"
                value={owningUnit}
                onChange={(e) => setOwningUnit(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="obs-new-description"
                className="block text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]"
              >
                Detail
              </label>
              <textarea
                id="obs-new-description"
                rows={3}
                required
                placeholder="Summarize the verification evidence or compliance exception..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#154CB3] focus:outline-none focus:ring-2 focus:ring-[#154CB3]/20"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#FFBA09] px-4 py-2.5 text-sm font-bold text-[#011F7B] shadow-xs transition-colors hover:bg-[#FFBA09]/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#011F7B]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Observation
            </button>
          </form>
        </Card>
      </div>

      <div className="lg:col-span-7">
        <Card accentColor="blue" className="h-full">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#154CB3]/15 bg-[#154CB3]/8 text-[#154CB3]"
                aria-hidden="true"
              >
                <BellRing className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Active Observations
                </h2>
                <p className="text-xs text-[#64748B]">
                  Reclassify severity or remove resolved exceptions
                </p>
              </div>
            </div>
            <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums">
              {observations.length} active
            </span>
          </div>

          {observations.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-[#64748B]">
              No active observations. Add a signal on the left to surface it on
              the executive overview.
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E8F0]">
              {observations.map((obs) => {
                const badge = SEVERITY_PILL[obs.severity];
                const Icon = badge.Icon;

                return (
                  <li key={obs.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <span
                          className={`mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${badge.classes}`}
                          title={badge.label}
                        >
                          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <input
                            type="text"
                            aria-label={`Observation title for ${obs.title}`}
                            value={obs.title}
                            onChange={(e) =>
                              onUpdateObservation(obs.id, {
                                title: e.target.value,
                              })
                            }
                            className="w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-semibold text-[#0F172A] hover:border-[#E2E8F0] focus:border-[#154CB3] focus:bg-[#FFFFFF] focus:outline-none"
                          />
                          <p className="mt-1 px-1.5 text-xs text-[#64748B] leading-relaxed">
                            {obs.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          aria-label={`Severity for ${obs.title}`}
                          value={obs.severity}
                          onChange={(e) =>
                            onUpdateObservation(obs.id, {
                              severity: e.target.value as ObservationSeverity,
                            })
                          }
                          className="rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#0F172A] focus:border-[#154CB3] focus:outline-none"
                        >
                          <option value="positive">Verified</option>
                          <option value="warning">Watch</option>
                          <option value="critical">Critical</option>
                        </select>

                        <button
                          type="button"
                          onClick={() => onDeleteObservation(obs.id)}
                          aria-label={`Delete ${obs.title}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0] text-[#64748B] transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#154CB3]"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
});
