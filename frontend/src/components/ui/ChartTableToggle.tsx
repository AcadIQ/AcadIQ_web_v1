"use client";

import { useRef, type KeyboardEvent } from "react";
import { BarChart3, Table2 } from "lucide-react";

export type ChartTableMode = "chart" | "table";

export interface ChartTableToggleProps {
  mode: ChartTableMode;
  onChange: (mode: ChartTableMode) => void;
  chartLabel?: string;
  tableLabel?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * Accessible segmented view toggle between Chart and Data Table modes
 * using aria-pressed buttons, arrow-key navigation, and high-contrast #011F7B active state.
 */
export function ChartTableToggle({
  mode,
  onChange,
  chartLabel = "Chart",
  tableLabel = "Table",
  ariaLabel = "Visualization view mode",
  className,
}: ChartTableToggleProps) {
  const chartButtonRef = useRef<HTMLButtonElement>(null);
  const tableButtonRef = useRef<HTMLButtonElement>(null);

  function handleKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    current: ChartTableMode,
  ) {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next: ChartTableMode = current === "chart" ? "table" : "chart";
      onChange(next);
      if (next === "chart") {
        chartButtonRef.current?.focus();
      } else {
        tableButtonRef.current?.focus();
      }
    }
  }

  const groupClasses = [
    "inline-flex items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div role="group" aria-label={ariaLabel} className={groupClasses}>
      <button
        ref={chartButtonRef}
        type="button"
        aria-pressed={mode === "chart"}
        onClick={() => onChange("chart")}
        onKeyDown={(e) => handleKeyDown(e, "chart")}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3] ${
          mode === "chart"
            ? "bg-[#011F7B] text-white shadow-xs"
            : "text-[#475569] hover:bg-white hover:text-[#0F172A]"
        }`}
      >
        <BarChart3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{chartLabel}</span>
      </button>

      <button
        ref={tableButtonRef}
        type="button"
        aria-pressed={mode === "table"}
        onClick={() => onChange("table")}
        onKeyDown={(e) => handleKeyDown(e, "table")}
        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#154CB3] ${
          mode === "table"
            ? "bg-[#011F7B] text-white shadow-xs"
            : "text-[#475569] hover:bg-white hover:text-[#0F172A]"
        }`}
      >
        <Table2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{tableLabel}</span>
      </button>
    </div>
  );
}

export default ChartTableToggle;
