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
  className?: string;
}

const TREND_CONFIG: Record<
  KpiTrend["direction"],
  { colorClass: string; Icon: typeof ArrowUpRight }
> = {
  up: {
    colorClass: "text-emerald-700",
    Icon: ArrowUpRight,
  },
  down: {
    colorClass: "text-rose-700",
    Icon: ArrowDownRight,
  },
  flat: {
    colorClass: "text-[#64748B]",
    Icon: Minus,
  },
};

/**
 * Institutional KPI metric card displaying tabular-numeral figures,
 * optional unit, directional trend indicator, and supporting context.
 */
export function KpiCard({
  label,
  value,
  unit,
  subtext,
  trend,
  accent = "primary",
  className,
}: KpiCardProps) {
  const trendConfig = trend ? TREND_CONFIG[trend.direction] : null;
  const TrendIcon = trendConfig?.Icon;

  return (
    <Card accentColor={accent} className={className}>
      <div className="p-5 flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[#64748B]">
          {label}
        </p>

        <div className="flex items-baseline flex-wrap gap-x-1">
          <span className="text-2xl sm:text-3xl font-bold tracking-tight text-[#011F7B] tabular-nums">
            {value}
          </span>
          {unit && (
            <span className="text-sm font-medium text-[#64748B] ml-1">
              {unit}
            </span>
          )}
        </div>

        {(trend || subtext) && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5">
            {trend && trendConfig && TrendIcon && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-semibold tabular-nums ${trendConfig.colorClass}`}
              >
                <TrendIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
