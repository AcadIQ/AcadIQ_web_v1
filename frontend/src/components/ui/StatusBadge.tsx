export type BadgeTone =
  | "on_track"
  | "watch"
  | "at_risk"
  | "growing"
  | "stable"
  | "declining"
  | "improving";

export interface StatusBadgeProps {
  status: BadgeTone;
  label?: string;
  className?: string;
}

interface ToneStyle {
  defaultLabel: string;
  pillClasses: string;
  dotClass: string;
}

const TONE_STYLES: Record<BadgeTone, ToneStyle> = {
  on_track: {
    defaultLabel: "On Track",
    pillClasses: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-600",
  },
  growing: {
    defaultLabel: "Growing",
    pillClasses: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-600",
  },
  improving: {
    defaultLabel: "Improving",
    pillClasses: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-600",
  },
  watch: {
    defaultLabel: "Watch",
    pillClasses: "bg-amber-50 text-amber-900 border-amber-200",
    dotClass: "bg-amber-600",
  },
  at_risk: {
    defaultLabel: "At Risk",
    pillClasses: "bg-rose-50 text-rose-800 border-rose-200",
    dotClass: "bg-rose-600",
  },
  declining: {
    defaultLabel: "Declining",
    pillClasses: "bg-rose-50 text-rose-800 border-rose-200",
    dotClass: "bg-rose-600",
  },
  stable: {
    defaultLabel: "Stable",
    pillClasses: "bg-slate-100 text-[#011F7B] border-[#E2E8F0]",
    dotClass: "bg-[#154CB3]",
  },
};

/**
 * WCAG 2.2 AA compliant institutional status pill with semantic tone indicator.
 */
export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const tone = TONE_STYLES[status];
  const classes = [
    "text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1.5 whitespace-nowrap",
    tone.pillClasses,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span className={classes}>
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${tone.dotClass}`}
        aria-hidden="true"
      />
      {label ?? tone.defaultLabel}
    </span>
  );
}

export default StatusBadge;
