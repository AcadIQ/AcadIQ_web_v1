"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import {
  MODULE2_TIME_RULES,
  type AttributeTimeRule,
} from "@/config/module2Defaults";
import type {
  AttributeRecord,
  DerivedValueRecord,
} from "@/lib/api/module2";

export interface PickedParameter {
  symbol: string;
  target_type: "attribute" | "derived_value";
  target_id: string;
  time_rule: AttributeTimeRule;
  component_note?: string;
}

export interface ParameterPickerProps {
  attributes: AttributeRecord[];
  derivedValues: DerivedValueRecord[];
  value: PickedParameter[];
  onChange: (next: PickedParameter[]) => void;
  /** Exclude a derived value ID (e.g. self when editing a derived value). */
  excludeDerivedId?: string;
}

export function ParameterPicker({
  attributes,
  derivedValues,
  value,
  onChange,
  excludeDerivedId,
}: ParameterPickerProps) {
  const [query, setQuery] = useState("");
  const [selectedSymbol, setSelectedSymbol] = useState("");
  const [selectedTimeRule, setSelectedTimeRule] =
    useState<AttributeTimeRule>("one_year");
  const [componentNote, setComponentNote] = useState("");

  // Deactivated attributes are excluded from the picker for new formulas/inputs.
  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    const activeAttrs = attributes
      .filter((a) => a.active)
      .map((a) => ({
        target_type: "attribute" as const,
        target_id: a.id,
        label: `${a.code} — ${a.title}`,
        sub: `${a.group} · Attribute`,
        defaultTimeRule: a.time_rule,
      }));

    const drvItems = derivedValues
      .filter((d) => d.id !== excludeDerivedId)
      .map((d) => ({
        target_type: "derived_value" as const,
        target_id: d.id,
        label: d.name,
        sub: `Derived value · ${d.unit}`,
        defaultTimeRule: d.time_rule,
      }));

    const all = [...activeAttrs, ...drvItems];
    if (!q) return all.slice(0, 12);
    return all
      .filter(
        (c) =>
          c.label.toLowerCase().includes(q) ||
          c.sub.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [attributes, derivedValues, excludeDerivedId, query]);

  const resolveLabel = (type: string, id: string): string => {
    if (type === "attribute") {
      const a = attributes.find((x) => x.id === id);
      return a ? `${a.code} — ${a.title}` : id;
    }
    const d = derivedValues.find((x) => x.id === id);
    return d ? d.name : id;
  };

  const handleAdd = (candidate: (typeof candidates)[number]) => {
    const sym = selectedSymbol.trim() || "P";
    onChange([
      ...value,
      {
        symbol: sym,
        target_type: candidate.target_type,
        target_id: candidate.target_id,
        time_rule: selectedTimeRule || candidate.defaultTimeRule,
        ...(componentNote.trim()
          ? { component_note: componentNote.trim() }
          : {}),
      },
    ]);
    setSelectedSymbol("");
    setComponentNote("");
  };

  return (
    <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC]/60 p-3.5">
      <div className="text-xs font-semibold text-[#0F172A]">
        Parameters (search active attributes &amp; derived values)
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search parameter attribute or derived value"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search attributes or derived..."
            className="w-full rounded-lg border border-[#E2E8F0] bg-white pl-8 pr-2.5 py-1.5 text-xs"
          />
        </div>

        <input
          type="text"
          aria-label="Parameter symbol"
          value={selectedSymbol}
          onChange={(e) => setSelectedSymbol(e.target.value)}
          placeholder="Symbol (e.g. NT, F, FRQ)"
          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
        />

        <select
          aria-label="Parameter time rule"
          value={selectedTimeRule}
          onChange={(e) =>
            setSelectedTimeRule(e.target.value as AttributeTimeRule)
          }
          className="rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
        >
          {MODULE2_TIME_RULES.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      <input
        type="text"
        aria-label="Component note (optional)"
        value={componentNote}
        onChange={(e) => setComponentNote(e.target.value)}
        placeholder="Component note if attribute holds multiple numbers (optional)"
        className="w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs"
      />

      <ul
        aria-label="Available parameter candidates"
        className="max-h-40 overflow-y-auto divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-white"
      >
        {candidates.length === 0 ? (
          <li className="px-3 py-2 text-xs text-[#64748B]">
            No active attributes or derived values match your search.
          </li>
        ) : (
          candidates.map((c) => (
            <li
              key={`${c.target_type}-${c.target_id}`}
              className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <div className="font-medium text-[#0F172A] truncate">
                  {c.label}
                </div>
                <div className="text-[11px] text-[#64748B]">{c.sub}</div>
              </div>
              <button
                type="button"
                onClick={() => handleAdd(c)}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#011F7B]/25 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#011F7B] hover:bg-[#011F7B]/5"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                Add
              </button>
            </li>
          ))
        )}
      </ul>

      {value.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
            Selected Parameters ({value.length})
          </div>
          <ul className="space-y-1.5">
            {value.map((p, idx) => (
              <li
                key={`${p.target_type}-${p.target_id}-${idx}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-mono font-semibold text-[#011F7B]">
                    {p.symbol}
                  </span>{" "}
                  = {resolveLabel(p.target_type, p.target_id)}{" "}
                  <span className="text-[#64748B]">
                    (
                    {MODULE2_TIME_RULES.find((r) => r.value === p.time_rule)
                      ?.label ?? p.time_rule}
                    )
                  </span>
                  {p.component_note && (
                    <div className="text-[11px] text-amber-800">
                      Note: {p.component_note}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Remove parameter ${p.symbol}`}
                  onClick={() =>
                    onChange(value.filter((_, i) => i !== idx))
                  }
                  className="rounded p-1 text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
