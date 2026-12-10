import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Card } from "./Card";

export interface KpiTrend {
  direction: "up" | "down" | "flat";
  text: string;
}

export interface KpiCardProps {
  label: string;
  value: string | number;
  unit?: string;
  subtext?: string;
  trend?: KpiTrend;
  accent?: "primary" | "blue" | "gold";
  icon?: ReactNode;
  className?: string;
}

const TREND_CONFIG: Record<
  KpiTrend["direction"],
  { colorClass: string; Icon: typeof ArrowUpRight }
> = {
  up: {
    colorClass: "text-[#154CB3]",
    Icon: ArrowUpRight,
  },
  down: {
    colorClass: "text-[#0F172A]",
    Icon: ArrowDownRight,
  },
  flat: {
    colorClass: "text-[#64748B]",
    Icon: Minus,
  },
};

const ICON_CONTAINER_CLASSES: Record<"primary" | "blue" | "gold", string> = {
  primary: "bg-[#011F7B]/10 text-[#011F7B] border-white/80",
  blue: "bg-[#154CB3]/10 text-[#154CB3] border-white/80",
  gold: "bg-[#FFBA09]/25 text-[#011F7B] border-[#FFBA09]/55",
};

/**
 * Institutional KPI metric card displaying tabular-numeral figures,
 * optional unit, tactile clay icon badge, directional trend indicator,
 * and supporting context.
 */
export function KpiCard({
  label,
  value,
  unit,
  subtext,
  trend,
  accent = "primary",
  icon,
  className,
}: KpiCardProps) {
  const trendConfig = trend ? TREND_CONFIG[trend.direction] : null;
  const TrendIcon = trendConfig?.Icon;
  const isGoldAttention = accent === "gold";

  return (
    <Card accentColor={accent} className={className}>
      <div className="p-5 sm:p-6 flex flex-col gap-3 h-full">
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
            {label}
          </p>
          {icon && (
            <span
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)] ${ICON_CONTAINER_CLASSES[accent]}`}
              aria-hidden="true"
            >
              {icon}
            </span>
          )}
        </div>

        <div className="flex items-baseline flex-wrap gap-x-1">
          <span
            className={`text-2xl sm:text-3xl font-bold tracking-tight tabular-nums ${
              accent === "primary" ? "text-[#011F7B]" : "text-[#0F172A]"
            }`}
          >
            {value}
          </span>
          {unit && (
            <span className="font-mono text-xs sm:text-sm font-medium text-[#64748B] ml-1 tabular-nums">
              {unit}
            </span>
          )}
        </div>

        {(trend || subtext) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-[#E2E8F0]/75 pt-3 mt-auto">
            {trend && trendConfig && TrendIcon && (
              <span
                className={
                  isGoldAttention
                    ? "inline-flex items-center gap-1 rounded-full border border-[#FFBA09]/60 bg-[#FFBA09]/20 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#0F172A] shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]"
                    : `inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${trendConfig.colorClass}`
                }
              >
                <TrendIcon
                  className={`h-3.5 w-3.5 shrink-0 ${isGoldAttention ? "text-[#011F7B]" : ""}`}
                  aria-hidden="true"
                />
                <span>{trend.text}</span>
              </span>
            )}
            {subtext && (
              <span className="text-xs text-[#64748B]">{subtext}</span>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

export default KpiCard;
