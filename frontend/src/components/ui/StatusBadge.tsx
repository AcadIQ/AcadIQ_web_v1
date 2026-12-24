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
    pillClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    dotClass: "bg-[#154CB3]",
  },
  growing: {
    defaultLabel: "Growing",
    pillClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    dotClass: "bg-[#154CB3]",
  },
  improving: {
    defaultLabel: "Improving",
    pillClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    dotClass: "bg-[#154CB3]",
  },
  watch: {
    defaultLabel: "Watch",
    pillClasses: "bg-[#FFBA09]/20 text-[#0F172A] border-[#FFBA09]/55",
    dotClass: "bg-[#B45309]",
  },
  at_risk: {
    defaultLabel: "At Risk",
    pillClasses: "bg-red-50 text-red-800 border-red-200",
    dotClass: "bg-red-700",
  },
  declining: {
    defaultLabel: "Declining",
    pillClasses: "bg-red-50 text-red-800 border-red-200",
    dotClass: "bg-red-700",
  },
  stable: {
    defaultLabel: "Stable",
    pillClasses: "bg-[#F8FAFC] text-[#011F7B] border-[#E2E8F0]",
    dotClass: "bg-[#011F7B]",
  },
};

/**
 * WCAG 2.2 AA compliant institutional status pill with semantic tone indicator.
 */
export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const tone = TONE_STYLES[status];
  const classes = [
    "text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums",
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
