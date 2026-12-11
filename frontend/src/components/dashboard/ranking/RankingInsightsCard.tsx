import {
  AlertTriangle,
  CheckCircle2,
  OctagonAlert,
  Sparkles,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import { StatusBadge, type BadgeTone } from "@/components/ui/StatusBadge";
import { RANKING_INSIGHTS, type RankingInsightItem } from "@/data/rankingMock";
import type { ObservationSeverity } from "@/types/institutional";

export interface RankingInsightsCardProps {
  insights?: RankingInsightItem[];
  className?: string;
}

const CLAY_SHADOW =
  "shadow-[0_6px_14px_rgba(1,31,123,0.08),inset_0_2px_4px_rgba(255,255,255,0.85)]";

const SEVERITY_META: Record<
  ObservationSeverity,
  {
    badgeTone: BadgeTone;
    badgeLabel: string;
    clayClasses: string;
    Icon: typeof CheckCircle2;
  }
> = {
  positive: {
    badgeTone: "on_track",
    badgeLabel: "Strength",
    clayClasses: "bg-[#154CB3]/10 text-[#011F7B] border-[#154CB3]/25",
    Icon: CheckCircle2,
  },
  warning: {
    badgeTone: "watch",
    badgeLabel: "Watch",
    clayClasses: "bg-[#FFBA09]/22 text-[#011F7B] border-[#FFBA09]/65",
    Icon: AlertTriangle,
  },
  critical: {
    badgeTone: "at_risk",
    badgeLabel: "Critical",
    clayClasses: "bg-red-50 text-red-700 border-red-200/90",
    Icon: OctagonAlert,
  },
};

/**
 * Severity-badged NIRF ranking insights card featuring glassmorphic Card
 * surface and soft 3D claymorphic severity icon badges.
 */
export function RankingInsightsCard({
  insights = RANKING_INSIGHTS,
  className,
}: RankingInsightsCardProps) {
  return (
    <Card className={["flex flex-col", className].filter(Boolean).join(" ")}>
      <section aria-label="Ranking intelligence insights">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#154CB3]/20 bg-[#154CB3]/10 text-[#011F7B] ${CLAY_SHADOW}`}
              aria-hidden="true"
            >
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#0F172A]">
                Ranking Insights
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Methodology signals &amp; priority interventions
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#011F7B] tabular-nums shrink-0 ${CLAY_SHADOW}`}
          >
            {insights.length} signals
          </span>
        </div>

        <ul className="divide-y divide-[#E2E8F0]">
          {insights.map((insight) => {
            const meta = SEVERITY_META[insight.severity];
            const SeverityIcon = meta.Icon;

            return (
              <li
                key={insight.id}
                className="px-5 py-4 flex items-start gap-3.5 transition-colors hover:bg-[#F8FAFC]/70"
              >
                <span
                  className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${meta.clayClasses} ${CLAY_SHADOW}`}
                  aria-hidden="true"
                >
                  <SeverityIcon className="h-4 w-4" />
                </span>

                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <StatusBadge
                      status={meta.badgeTone}
                      label={meta.badgeLabel}
                    />
                  </div>
                  <p className="text-xs sm:text-[13px] text-[#0F172A] leading-relaxed">
                    {insight.message}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </Card>
  );
}

export default RankingInsightsCard;
